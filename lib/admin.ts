import type { PoolClient } from "pg";

import { type SessionContext } from "./auth";
import { inTransaction, oneOrNull, withClient } from "./db";
import { publicId } from "./goa/domain/shared";
import { ApiError, stringValue } from "./http";
import { generateOpaqueToken, hashPassword, hashToken } from "./security";

/**
 * Platform-admin console services (`/admin`). Deliberately metadata-only: counts, sizes, timestamps and
 * who-did-what rows, never group or challenge *content*, and never the power to delete a third party's
 * content (docs/architecture.md › Administração e privacidade). There is no global bin here: a binned object
 * is the owner's to restore or destroy.
 *
 * The one power over an account's access is the new-password link: the admin hands it to the person (there
 * is no e-mail channel) and the person picks the password. The admin never sees or sets it, the link works
 * once within an hour, and every link is written to `admin_actions`, which the panel cannot erase.
 */

const RESET_LINK_LIFETIME_MINUTES = 60;

async function logAdminAction(client: PoolClient, actorUserId: string | null, targetUserId: string, action: string) {
  await client.query(
    "INSERT INTO admin_actions (id, actor_user_id, target_user_id, action, created_at) VALUES ($1, $2, $3, $4, now())",
    [publicId(), actorUserId, targetUserId, action],
  );
}

function windowDays(params: URLSearchParams): number {
  return Math.min(365, Math.max(7, Number.parseInt(params.get("days") ?? "30", 10) || 30));
}

/**
 * The front page of the console: is anyone using it? Active people, people who came back on another day,
 * challenges in use, open feedback and eight weeks of records. Every account counts, the team's too.
 */
export async function adminSummary(params: URLSearchParams) {
  const days = windowDays(params);
  const since = "now() - make_interval(days => $1::int)";
  return withClient(async (client) => {
    const totals = (await client.query<{
      accounts: number; active_people: number; returning_people: number;
      challenges_open: number; challenges_used: number; feedback_received: number; feedback_blocked: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM users u WHERE u.deleted_at IS NULL) AS accounts,
        (SELECT count(DISTINCT e.created_by_user_id)::int FROM entries e
          WHERE e.deleted_at IS NULL AND e.created_at > ${since}) AS active_people,
        (SELECT count(*)::int FROM (SELECT e.created_by_user_id FROM entries e
          WHERE e.deleted_at IS NULL AND e.created_at > ${since}
          GROUP BY 1 HAVING count(DISTINCT e.created_at::date) >= 2) t) AS returning_people,
        (SELECT count(*)::int FROM challenges c WHERE c.deleted_at IS NULL AND c.status = 'active') AS challenges_open,
        (SELECT count(DISTINCT e.challenge_id)::int FROM entries e JOIN challenges c ON c.id = e.challenge_id
          WHERE e.deleted_at IS NULL AND c.deleted_at IS NULL AND e.created_at > ${since}) AS challenges_used,
        (SELECT count(*)::int FROM feedback f WHERE f.created_at > ${since}) AS feedback_received,
        (SELECT count(*)::int FROM feedback f WHERE f.created_at > ${since} AND f.impact = 'blocked') AS feedback_blocked`,
      [days],
    )).rows[0];

    const weekly = await client.query<{ week: string; accounts: number; entries: number }>(
      `WITH weeks AS (
         SELECT generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '1 week') AS w
       )
       SELECT to_char(w, 'YYYY-MM-DD') AS week,
         (SELECT count(*)::int FROM users u WHERE u.created_at >= w AND u.created_at < w + interval '1 week') AS accounts,
         (SELECT count(*)::int FROM entries e WHERE e.deleted_at IS NULL
            AND e.created_at >= w AND e.created_at < w + interval '1 week') AS entries
       FROM weeks ORDER BY w`,
    );

    return {
      windowDays: days,
      accounts: totals.accounts,
      activePeople: totals.active_people,
      returningPeople: totals.returning_people,
      challengesOpen: totals.challenges_open,
      challengesUsed: totals.challenges_used,
      feedbackReceived: totals.feedback_received,
      feedbackBlocked: totals.feedback_blocked,
      weekly: weekly.rows.map((row) => ({ week: row.week, accountsCreated: row.accounts, entriesRecorded: row.entries })),
    };
  });
}

/**
 * How challenges are born and what people customise. Counts and medians only, never a title, name, score,
 * comment or field value. Every figure is a server-confirmed row (an `audit_events` row is written in the
 * same transaction as the change it records), so abandoned attempts don't show.
 */
export async function adminInsights(params: URLSearchParams) {
  const days = windowDays(params);
  const since = "now() - make_interval(days => $1::int)";
  return withClient(async (client) => {
    const one = async <T extends Record<string, unknown>>(sql: string) => (await client.query<T>(sql, [days])).rows[0];

    const audit = await one<{
      created: number; copied_template: number; copied_challenge: number; libraries: number;
      shared_types: number; recommenders: number; scheduled_items: number;
    }>(`SELECT
        count(*) FILTER (WHERE a.action = 'challenge.created')::int AS created,
        count(*) FILTER (WHERE a.action = 'challenge.duplicated' AND a.after->>'fromTemplate' = 'true')::int AS copied_template,
        count(*) FILTER (WHERE a.action = 'challenge.duplicated' AND coalesce(a.after->>'fromTemplate', 'false') <> 'true')::int AS copied_challenge,
        count(*) FILTER (WHERE a.action = 'catalog.library_created')::int AS libraries,
        count(*) FILTER (WHERE a.action = 'entry_type.created' AND a.after->>'answerScope' = 'shared')::int AS shared_types,
        count(*) FILTER (WHERE a.action = 'catalog.recommender_created')::int AS recommenders,
        count(*) FILTER (WHERE a.action = 'item.updated' AND jsonb_exists(a.after, 'schedulePrecision'))::int AS scheduled_items
       FROM audit_events a WHERE a.created_at > ${since}`);

    const byRecipe = await client.query<{ recipe: string; count: number }>(
      `SELECT coalesce(c.recipe_key, 'sem modelo') AS recipe, count(*)::int AS count
         FROM challenges c WHERE c.created_at > ${since}
        GROUP BY 1 ORDER BY 2 DESC`,
      [days],
    );

    const firstRecord = await one<{ cohort: number; with_first_entry: number; median_hours: number | null }>(
      `WITH cohort AS (
         SELECT c.created_at,
                (SELECT min(e.created_at) FROM entries e WHERE e.challenge_id = c.id AND e.deleted_at IS NULL) AS first_entry
           FROM challenges c WHERE c.created_at > ${since}
       )
       SELECT count(*)::int AS cohort, count(first_entry)::int AS with_first_entry,
              (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_entry - created_at) / 3600)
                 FILTER (WHERE first_entry IS NOT NULL))::float8 AS median_hours
         FROM cohort`,
    );

    return {
      windowDays: days,
      creation: {
        challengesCreated: audit.created,
        copiedFromTemplate: audit.copied_template,
        copiedFromChallenge: audit.copied_challenge,
        byRecipe: byRecipe.rows.map((row) => ({ recipe: row.recipe, count: row.count })),
        customization: {
          librariesCreated: audit.libraries,
          sharedResponseTypesCreated: audit.shared_types,
          externalRecommendersSaved: audit.recommenders,
          itemsScheduled: audit.scheduled_items,
        },
        firstRecord: {
          challengesCreated: firstRecord.cohort,
          withFirstRecord: firstRecord.with_first_entry,
          medianHoursToFirstRecord: firstRecord.median_hours === null ? null : Number(firstRecord.median_hours.toFixed(1)),
        },
      },
    };
  });
}

export const ADMIN_USERS_PAGE_SIZE = 30;
export const ADMIN_USERS_MAX_PAGES = 20;
/** The list never reaches past the newest 600 accounts that match the search (20 pages of 30). */
const ADMIN_USERS_WINDOW = ADMIN_USERS_PAGE_SIZE * ADMIN_USERS_MAX_PAGES;
const IDLE_AFTER_DAYS = 30;
const USER_FILTERS = new Set(["all", "active", "idle", "off"]);

/**
 * One page of accounts, newest first. Built to stay cheap at any size: it takes only the newest 600
 * accounts matching the name / @username search (an index read on `created_at`), works out each one's
 * state inside that window, and counts the state filters there too; `capped` says older matches exist,
 * which a search reaches. A removed account is not listed. "Idle" is an account no one has signed into
 * for 30 days; "off" is banned by an admin or paused by the person.
 */
export async function adminUsers(params: URLSearchParams) {
  const filter = USER_FILTERS.has(params.get("filter") ?? "") ? params.get("filter")! : "all";
  const page = Math.min(ADMIN_USERS_MAX_PAGES, Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1));
  const search = (params.get("q") ?? "").trim().toLowerCase().replace(/^@/, "").slice(0, 80);
  const pattern = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  return withClient(async (client) => {
    // $1 = search pattern ('%%' matches all), $2 = window size (one more than shown, to tell if it's capped).
    const base = `
      WITH recent AS (
        SELECT u.*, row_number() OVER (ORDER BY u.created_at DESC, u.id) AS position
          FROM users u
         WHERE u.deleted_at IS NULL
           AND ($1 = '%%' OR lower(u.display_name) LIKE $1 OR u.username_normalized LIKE $1)
         ORDER BY u.created_at DESC, u.id
         LIMIT $2
      ), stated AS (
        SELECT r.*,
               (SELECT max(s.last_seen_at) FROM sessions s WHERE s.user_id = r.id) AS last_seen_at
          FROM recent r
         WHERE r.position <= ${ADMIN_USERS_WINDOW}
      ), people AS (
        SELECT p.*,
               CASE
                 WHEN p.disabled_at IS NOT NULL OR p.deactivated_at IS NOT NULL THEN 'off'
                 WHEN coalesce(p.last_seen_at, p.created_at) < now() - interval '${IDLE_AFTER_DAYS} days' THEN 'idle'
                 ELSE 'active'
               END AS state
          FROM stated p
      )`;
    const window = [pattern, ADMIN_USERS_WINDOW + 1];
    const tally = (await client.query<{ all: number; active: number; idle: number; off: number; capped: boolean }>(
      `${base}
       SELECT count(*)::int AS all,
              count(*) FILTER (WHERE state = 'active')::int AS active,
              count(*) FILTER (WHERE state = 'idle')::int AS idle,
              count(*) FILTER (WHERE state = 'off')::int AS off,
              (SELECT count(*) FROM recent) > ${ADMIN_USERS_WINDOW} AS capped
         FROM people`,
      window,
    )).rows[0];
    const counts = { all: tally.all, active: tally.active, idle: tally.idle, off: tally.off };
    const total = filter === "all" ? counts.all : counts[filter as "active" | "idle" | "off"];
    const pages = Math.max(1, Math.ceil(total / ADMIN_USERS_PAGE_SIZE));
    const current = Math.min(page, pages);
    const result = await client.query<{
      id: string;
      display_name: string;
      username: string;
      email: string | null;
      created_at: Date;
      disabled_at: Date | null;
      deactivated_at: Date | null;
      platform_admin: boolean;
      has_password: boolean;
      has_google: boolean;
      last_seen_at: Date | null;
      groups_member: number;
      groups_owned: number;
      active_sessions: number;
      reset_expires_at: Date | null;
    }>(
      `${base}
       SELECT p.id, p.display_name, p.username, p.email, p.created_at, p.disabled_at, p.deactivated_at,
              p.platform_admin, p.last_seen_at,
              (p.password_hash IS NOT NULL AND p.password_hash <> 'ACCOUNT-DELETED') AS has_password,
              EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = p.id AND i.provider = 'google') AS has_google,
              (SELECT count(*)::int FROM group_members gm JOIN groups g ON g.id = gm.group_id
                WHERE gm.user_id = p.id AND gm.removed_at IS NULL AND g.kind = 'standard' AND g.deleted_at IS NULL) AS groups_member,
              (SELECT count(*)::int FROM groups g
                WHERE g.owner_user_id = p.id AND g.kind = 'standard' AND g.deleted_at IS NULL) AS groups_owned,
              (SELECT count(*)::int FROM sessions s
                WHERE s.user_id = p.id AND s.revoked_at IS NULL AND s.expires_at > now()) AS active_sessions,
              (SELECT max(t.expires_at) FROM password_reset_tokens t
                WHERE t.user_id = p.id AND t.used_at IS NULL AND t.expires_at > now()) AS reset_expires_at
         FROM people p
        WHERE ($3::text = 'all' OR p.state = $3)
        ORDER BY p.position
        LIMIT $4 OFFSET $5`,
      [...window, filter, ADMIN_USERS_PAGE_SIZE, (current - 1) * ADMIN_USERS_PAGE_SIZE],
    );
    const iso = (value: Date | null) => (value ? value.toISOString() : null);
    return {
      page: current,
      pageSize: ADMIN_USERS_PAGE_SIZE,
      pages,
      total,
      counts,
      capped: tally.capped,
      users: result.rows.map((user) => ({
        id: user.id,
        name: user.display_name,
        username: user.username,
        email: user.email,
        createdAt: user.created_at.toISOString(),
        disabledAt: iso(user.disabled_at),
        deactivatedAt: iso(user.deactivated_at),
        deletedAt: null,
        platformAdmin: user.platform_admin,
        signIn: { password: user.has_password, google: user.has_google },
        lastSeenAt: iso(user.last_seen_at),
        groupsMember: user.groups_member,
        groupsOwned: user.groups_owned,
        activeSessions: user.active_sessions,
        resetLinkExpiresAt: iso(user.reset_expires_at),
      })),
    };
  });
}

/** Space in the database, what the admins did to accounts, and the breadcrumbs of permanent deletions. */
export async function adminSystem() {
  return withClient(async (client) => {
    const size = (await client.query<{ bytes: string }>("SELECT pg_database_size(current_database())::bigint::text AS bytes")).rows[0];
    const tables = await client.query<{ name: string; bytes: string }>(
      `SELECT c.relname AS name, pg_total_relation_size(c.oid)::bigint::text AS bytes
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
        ORDER BY pg_total_relation_size(c.oid) DESC
        LIMIT 8`,
    );
    const actions = await client.query<{ id: string; action: string; created_at: Date; actor: string | null; target: string | null }>(
      `SELECT a.id, a.action, a.created_at, actor.username AS actor,
              CASE WHEN target.deleted_at IS NULL THEN target.username END AS target
         FROM admin_actions a
         LEFT JOIN users actor ON actor.id = a.actor_user_id
         LEFT JOIN users target ON target.id = a.target_user_id
        ORDER BY a.created_at DESC LIMIT 100`,
    );
    const deletions = await client.query<{ id: string; action: string; entity_kind: string; created_at: Date; actor: string | null }>(
      `SELECT s.id, s.action, s.entity_kind, s.created_at, u.username AS actor
         FROM system_audit_events s LEFT JOIN users u ON u.id = s.actor_user_id
        ORDER BY s.created_at DESC LIMIT 50`,
    );
    return {
      databaseBytes: Number(size.bytes),
      tables: tables.rows.map((table) => ({ name: table.name, bytes: Number(table.bytes) })),
      adminActions: actions.rows.map((row) => ({
        id: row.id, action: row.action, createdAt: row.created_at.toISOString(), actor: row.actor, target: row.target,
      })),
      deletions: deletions.rows.map((row) => ({
        id: row.id, action: row.action, entityKind: row.entity_kind, createdAt: row.created_at.toISOString(), actor: row.actor,
      })),
    };
  });
}

/** Locks the target row and refuses the console's own account and any other admin's. */
async function lockTarget(client: PoolClient, session: SessionContext, userId: string, selfMessage: string) {
  if (userId === session.user.id) throw new ApiError(400, "self_target", selfMessage);
  const target = await oneOrNull<{ platform_admin: boolean; disabled_at: Date | null; deleted_at: Date | null }>(
    client,
    "SELECT platform_admin, disabled_at, deleted_at FROM users WHERE id = $1 FOR UPDATE",
    [userId],
  );
  if (!target || target.deleted_at) throw new ApiError(404, "not_found", "Conta não encontrada.");
  return target;
}

export async function setUserDisabled(session: SessionContext, body: Record<string, unknown>) {
  const userId = stringValue(body, "userId", { min: 1, max: 100 })!;
  const disabled = body.disabled === true;
  return inTransaction(async (client) => {
    const target = await lockTarget(client, session, userId, "Você não pode desativar a própria conta.");
    if (target.platform_admin) {
      throw new ApiError(400, "admin_target", "Contas de administração não podem ser desativadas pelo painel.");
    }
    await client.query(
      `UPDATE users SET disabled_at = ${disabled ? "now()" : "NULL"}, updated_at = now() WHERE id = $1`,
      [userId],
    );
    let revoked = 0;
    if (disabled) {
      const result = await client.query(
        `UPDATE sessions SET revoked_at = now(), revoke_reason = 'admin_disable'
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      revoked = result.rowCount ?? 0;
      // A banned account has no business holding a way back in.
      await client.query("DELETE FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL", [userId]);
    }
    await logAdminAction(client, session.user.id, userId, disabled ? "account.disabled" : "account.enabled");
    return { userId, disabled, sessionsRevoked: revoked };
  });
}

export async function revokeUserSessions(session: SessionContext, body: Record<string, unknown>) {
  const userId = stringValue(body, "userId", { min: 1, max: 100 })!;
  return inTransaction(async (client) => {
    const result = await client.query(
      `UPDATE sessions SET revoked_at = now(), revoke_reason = 'admin_revoke'
        WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    await logAdminAction(client, session.user.id, userId, "sessions.revoked");
    return { userId, sessionsRevoked: result.rowCount ?? 0 };
  });
}

export async function setUserPlatformAdmin(session: SessionContext, body: Record<string, unknown>) {
  const userId = stringValue(body, "userId", { min: 1, max: 100 })!;
  const platformAdmin = body.platformAdmin === true;
  return inTransaction(async (client) => {
    const target = await lockTarget(client, session, userId, "Você não pode mudar o próprio acesso de administração.");
    if (platformAdmin && target.disabled_at) {
      throw new ApiError(400, "disabled_target", "Reative a conta antes de torná-la administradora.");
    }
    await client.query(
      "UPDATE users SET platform_admin = $2, updated_at = now() WHERE id = $1",
      [userId, platformAdmin],
    );
    await logAdminAction(client, session.user.id, userId, platformAdmin ? "admin.granted" : "admin.revoked");
    return { userId, platformAdmin };
  });
}

/**
 * Issues a one-time new-password link for someone who lost their password. Any older open link for the
 * same account dies. The raw token travels only in the reply (the admin copies it into a message); the
 * database keeps its hash. Not for the admin's own account (that's Account › password) nor another admin's.
 */
export async function createResetLink(session: SessionContext, body: Record<string, unknown>) {
  const userId = stringValue(body, "userId", { min: 1, max: 100 })!;
  const rawToken = generateOpaqueToken();
  const tokenHash = await hashToken(rawToken);
  return inTransaction(async (client) => {
    const target = await lockTarget(client, session, userId, "Para a sua conta, troque a senha em Conta.");
    if (target.platform_admin) throw new ApiError(400, "admin_target", "Contas de administração trocam a senha pela própria conta.");
    if (target.disabled_at) throw new ApiError(400, "disabled_target", "Reative a conta antes de gerar um link.");
    await client.query("DELETE FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL", [userId]);
    const row = (await client.query<{ expires_at: Date }>(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, now(), now() + make_interval(mins => $4)) RETURNING expires_at`,
      [publicId(), userId, tokenHash, RESET_LINK_LIFETIME_MINUTES],
    )).rows[0];
    await logAdminAction(client, session.user.id, userId, "password_link.created");
    // The token rides in the fragment: browsers never send it to the server, so no log or referrer holds it.
    return { userId, path: `/nova-senha#${rawToken}`, expiresAt: row.expires_at.toISOString() };
  });
}

export async function cancelResetLink(session: SessionContext, body: Record<string, unknown>) {
  const userId = stringValue(body, "userId", { min: 1, max: 100 })!;
  return inTransaction(async (client) => {
    const result = await client.query("DELETE FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL", [userId]);
    if (result.rowCount) await logAdminAction(client, session.user.id, userId, "password_link.cancelled");
    return { userId, cancelled: (result.rowCount ?? 0) > 0 };
  });
}

/** Finds the open link a token belongs to, or refuses with one message for every way it can be wrong. */
async function openResetLink(client: PoolClient, rawToken: unknown, lock: boolean) {
  let tokenHash: string;
  try {
    tokenHash = await hashToken(rawToken);
  } catch {
    throw new ApiError(400, "invalid_reset_link", "Este link não vale mais. Peça um novo.");
  }
  const link = await oneOrNull<{ id: string; user_id: string; username: string; display_name: string }>(
    client,
    `SELECT t.id, t.user_id, u.username, u.display_name
       FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now()
        AND u.deleted_at IS NULL AND u.disabled_at IS NULL
      ${lock ? "FOR UPDATE OF t" : ""}`,
    [tokenHash],
  );
  if (!link) throw new ApiError(400, "invalid_reset_link", "Este link não vale mais. Peça um novo.");
  return link;
}

/** Who a new-password link is for, so the page can greet them before they type. */
export async function checkResetLink(body: Record<string, unknown>) {
  return withClient(async (client) => {
    const link = await openResetLink(client, body.token, false);
    return { username: link.username, name: link.display_name };
  });
}

/**
 * Uses a new-password link: sets the password the person chose, spends the link and signs every device
 * out. The person then signs in as usual.
 */
export async function redeemResetLink(body: Record<string, unknown>) {
  const passwordHash = await hashPassword(body.password).catch(() => {
    throw new ApiError(400, "invalid_password", "A nova senha precisa ter ao menos 10 caracteres.");
  });
  return inTransaction(async (client) => {
    const link = await openResetLink(client, body.token, true);
    await client.query("UPDATE password_reset_tokens SET used_at = now() WHERE id = $1", [link.id]);
    await client.query(
      "UPDATE users SET password_hash = $2, password_changed_at = now(), updated_at = now() WHERE id = $1",
      [link.user_id, passwordHash],
    );
    await client.query(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'password_reset' WHERE user_id = $1 AND revoked_at IS NULL",
      [link.user_id],
    );
    await logAdminAction(client, link.user_id, link.user_id, "password_link.used");
    return { username: link.username };
  });
}
