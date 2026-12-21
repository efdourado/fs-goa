import type { PoolClient } from "pg";
import { inTransaction, oneOrNull, withClient } from "./db";
import { writeSystemAudit } from "./goa/domain/audit";
import { purgeGroupRows, purgeMemberFromGroup } from "./goa/purge";
import { ApiError, cookieValue, requireMutationOrigin } from "./http";
import { rateLimit, rateLimitWrites } from "./rate-limit";
import {
  clearSessionCookie,
  deriveCsrfToken,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  normalizeUsername,
  serializeSessionCookie,
  SESSION_COOKIE_MAX_AGE_SECONDS,
  SESSION_COOKIE_NAME,
  verifyCsrfToken,
  verifyPassword,
} from "./security";

export type GroupRole = "owner" | "admin" | "participant";

interface AuthenticatedUser {
  id: string;
  name: string;
  username: string;
  email: string | null;
  platformAdmin: boolean;
  /** Reversible self-service "deactivate account" — the SPA shows only a reactivate screen. */
  deactivated: boolean;
  /** False for an account born from Google / Apple that never set a password. */
  hasPassword: boolean;
}

export interface SessionContext {
  id: string;
  rawToken: string;
  user: AuthenticatedUser;
}

interface UserRow {
  id: string;
  display_name: string;
  username: string;
  email: string | null;
  password_hash: string | null;
  platform_admin: boolean;
  deactivated_at?: Date | null;
}

interface SessionRow extends UserRow {
  session_id: string;
  last_seen_at: Date;
}

const DUMMY_PASSWORD_HASH =
  "PBKDF2-SHA256$v=1$i=600000$l=32$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const SESSION_LIFETIME_MS = SESSION_COOKIE_MAX_AGE_SECONDS * 1_000;
/** How stale `last_seen_at` may get before a request bothers to refresh it. */
const SESSION_TOUCH_INTERVAL_MS = 15 * 60 * 1_000;
const LOGIN_MAX_FAILURES = 10;

/** Login accepts a username or an e-mail — resolve which, and how to normalize it. */
function resolveIdentifier(raw: unknown): { column: "username_normalized" | "email_normalized"; value: string } {
  if (typeof raw === "string" && raw.includes("@")) {
    const { normalized } = normalizeEmail(raw);
    if (normalized) return { column: "email_normalized", value: normalized };
  }
  try {
    return { column: "username_normalized", value: normalizeUsername(raw) };
  } catch {
    return { column: "username_normalized", value: "invalid_login" };
  }
}

export function publicUser(row: UserRow): AuthenticatedUser {
  return {
    id: row.id,
    name: row.display_name,
    username: row.username,
    email: row.email,
    platformAdmin: row.platform_admin === true,
    deactivated: row.deactivated_at != null,
    hasPassword: row.password_hash != null,
  };
}

export function normalizeEmail(value: unknown): { email: string | null; normalized: string | null } {
  if (value === undefined || value === null || value === "") return { email: null, normalized: null };
  if (typeof value !== "string" || value.length > 254) {
    throw new ApiError(400, "invalid_email", "E-mail inválido.");
  }
  const email = value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    throw new ApiError(400, "invalid_email", "E-mail inválido.");
  }
  return { email, normalized: email.normalize("NFKC").toLowerCase() };
}

export function displayName(value: unknown): string {
  if (typeof value !== "string") throw new ApiError(400, "invalid_name", "Informe seu nome.");
  const name = value.trim();
  if (Array.from(name).length < 2 || Array.from(name).length > 80) {
    throw new ApiError(400, "invalid_name", "O nome precisa ter entre 2 e 80 caracteres.");
  }
  return name;
}

export async function createSession(client: PoolClient, userId: string): Promise<{ rawToken: string; id: string }> {
  const rawToken = generateOpaqueToken();
  const tokenHash = await hashToken(rawToken);
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
  await client.query(
    `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at)
     VALUES ($1, $2, $3, now(), $4, now())`,
    [id, userId, tokenHash, expiresAt],
  );
  return { rawToken, id };
}

export async function registerAccount(body: Record<string, unknown>): Promise<{
  user: AuthenticatedUser;
  csrfToken: string;
  setCookie: string;
}> {
  let usernameNormalized: string;
  try {
    usernameNormalized = normalizeUsername(body.username);
  } catch {
    throw new ApiError(400, "invalid_username", "Use de 3 a 32 letras minúsculas, números, ponto, hífen ou sublinhado.");
  }
  const name = displayName(body.name);
  const username = usernameNormalized;
  const email = normalizeEmail(body.email);

  let passwordHash: string;
  try {
    passwordHash = await hashPassword(body.password);
  } catch {
    throw new ApiError(400, "invalid_password", "A senha precisa ter ao menos 10 caracteres.");
  }

  try {
    return await inTransaction(async (client) => {
      const userId = crypto.randomUUID();
      const inserted = await oneOrNull<UserRow>(
        client,
        `INSERT INTO users
          (id, display_name, username, username_normalized, email, email_normalized, password_hash,
           password_changed_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now(), now())
         RETURNING id, display_name, username, email, password_hash, platform_admin`,
        [userId, name, username, usernameNormalized, email.email, email.normalized, passwordHash],
      );
      if (!inserted) throw new Error("User insert did not return a row.");
      const session = await createSession(client, userId);
      return {
        user: publicUser(inserted),
        csrfToken: await deriveCsrfToken(session.rawToken),
        setCookie: serializeSessionCookie(session.rawToken),
      };
    });
  } catch (error) {
    const violation = error as { code?: string; constraint?: string };
    if (violation.code === "23505") {
      if (violation.constraint === "users_email_normalized_uidx") {
        throw new ApiError(409, "email_taken", "Esse e-mail já está em uso.");
      }
      throw new ApiError(409, "username_taken", "Esse nome de usuário já está em uso.");
    }
    throw error;
  }
}

/**
 * The lockout counts failures per identifier *and* address. Keyed by the identifier alone, anyone who knows a
 * username (visible through @-invites) could keep its owner locked out with ten wrong passwords. Guessing from
 * many addresses is held back by the per-IP login limit and the cost of each hash. The pair is hashed so a long
 * e-mail plus an address still fits the key, and no raw address is stored. Without an address (off Vercel, where
 * a client could forge one) the key stays the identifier.
 */
async function loginAttemptKey(identifier: string, ip: string | null): Promise<string> {
  if (!ip) return identifier;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${identifier}\n${ip}`));
  return `ip:${Buffer.from(digest).toString("base64url")}`;
}

async function loginAllowed(client: PoolClient, username: string): Promise<boolean> {
  const row = await oneOrNull<{ failure_count: number; window_started_at: Date; locked_until: Date | null }>(
    client,
    `SELECT failure_count, window_started_at, locked_until
       FROM login_attempts WHERE username_normalized = $1`,
    [username],
  );
  return !row?.locked_until || row.locked_until.getTime() <= Date.now();
}

async function recordLoginFailure(client: PoolClient, username: string): Promise<void> {
  await client.query(
    `INSERT INTO login_attempts (username_normalized, window_started_at, failure_count, locked_until)
     VALUES ($1, now(), 1, NULL)
     ON CONFLICT (username_normalized) DO UPDATE SET
       failure_count = CASE
         WHEN login_attempts.window_started_at < now() - interval '15 minutes' THEN 1
         ELSE login_attempts.failure_count + 1 END,
       window_started_at = CASE
         WHEN login_attempts.window_started_at < now() - interval '15 minutes' THEN now()
         ELSE login_attempts.window_started_at END,
       locked_until = CASE
         WHEN login_attempts.window_started_at >= now() - interval '15 minutes'
          AND login_attempts.failure_count + 1 >= $2
         THEN now() + interval '15 minutes' ELSE NULL END`,
    [username, LOGIN_MAX_FAILURES],
  );
}

/**
 * Checks the password of a known account under the same lockout as the login form (keyed by its username),
 * for steps that prove ownership without a login, such as joining Google / Apple to an existing account.
 */
export async function checkAccountPassword(
  client: PoolClient,
  account: { username_normalized: string; password_hash: string | null },
  password: unknown,
  ip: string | null,
): Promise<boolean> {
  const attemptKey = await loginAttemptKey(account.username_normalized, ip);
  if (!(await loginAllowed(client, attemptKey))) {
    throw new ApiError(429, "login_limited", "Muitas tentativas. Aguarde 15 minutos.");
  }
  const matches = await verifyPassword(password, account.password_hash ?? DUMMY_PASSWORD_HASH);
  if (!matches || account.password_hash === null) {
    await recordLoginFailure(client, attemptKey);
    return false;
  }
  await client.query("DELETE FROM login_attempts WHERE username_normalized = $1", [attemptKey]);
  return true;
}

export async function loginAccount(body: Record<string, unknown>, ip: string | null = null): Promise<{
  user: AuthenticatedUser;
  csrfToken: string;
  setCookie: string;
}> {
  const identifier = resolveIdentifier(body.username);
  const password = body.password;
  const attemptKey = await loginAttemptKey(identifier.value, ip);

  const outcome = await inTransaction(async (client) => {
    if (!(await loginAllowed(client, attemptKey))) {
      throw new ApiError(429, "login_limited", "Muitas tentativas. Aguarde 15 minutos.");
    }
    const row = await oneOrNull<UserRow>(
      client,
      // A deactivated account can still sign in — it lands on the reactivate
      // screen. An admin-banned account (`disabled_at`) cannot.
      `SELECT id, display_name, username, email, password_hash, platform_admin, deactivated_at
         FROM users WHERE ${identifier.column} = $1 AND disabled_at IS NULL`,
      [identifier.value],
    );
    const matches = await verifyPassword(password, row?.password_hash ?? DUMMY_PASSWORD_HASH);
    if (!row || !matches) {
      // Returned, not thrown: a throw would roll the transaction back and take the failure count with it.
      await recordLoginFailure(client, attemptKey);
      return null;
    }

    await client.query("DELETE FROM login_attempts WHERE username_normalized = $1", [attemptKey]);
    const session = await createSession(client, row.id);
    return {
      user: publicUser(row),
      csrfToken: await deriveCsrfToken(session.rawToken),
      setCookie: serializeSessionCookie(session.rawToken),
    };
  });
  if (!outcome) throw new ApiError(401, "invalid_credentials", "Usuário ou senha incorretos.");
  return outcome;
}

// Self-service password reset is on hold for V1: it needs an e-mail channel to
// deliver the link, and linking a mail provider is out of scope (docs/architecture.md › Fora de escopo).
// The whole visible flow — the "forgot password" screen, `/api/auth/forgot`,
// `/api/auth/reset`, the pending-request indicator in `/admin` and the operator
// script — was removed on 2026-09-06. The `password_reset_tokens` table is left
// in place, dormant, so switching the flow back on later is a code change only.
// Authenticated password change (`updateAccount` below, with the current
// password) is unaffected.

export async function updateAccount(
  session: SessionContext,
  body: Record<string, unknown>,
): Promise<{ user: AuthenticatedUser }> {
  // The username is not self-editable yet. An e-mail can be added once by whoever has none; after that it stays.
  if (body.username !== undefined) {
    throw new ApiError(403, "username_locked", "O nome de usuário não pode ser alterado.");
  }
  const emailLocked = () => new ApiError(403, "email_locked", "Ainda não dá para alterar o e-mail.");
  const wantsEmail = body.email !== undefined;
  if (wantsEmail && session.user.email) throw emailLocked();
  const email = normalizeEmail(typeof body.email === "string" ? body.email.trim() : body.email);
  if (wantsEmail && !email.normalized) throw new ApiError(400, "invalid_email", "E-mail inválido.");
  const wantsName = body.name !== undefined;
  const wantsPassword = typeof body.newPassword === "string" && body.newPassword !== "";
  if (!wantsName && !wantsPassword && !wantsEmail) {
    throw new ApiError(400, "nothing_to_update", "Nada para atualizar.");
  }
  const name = wantsName ? displayName(body.name) : null;
  const newPasswordHash = wantsPassword ? await hashPassword(body.newPassword).catch(() => {
    throw new ApiError(400, "invalid_password", "A nova senha precisa ter ao menos 10 caracteres.");
  }) : null;

  if (wantsEmail) await rateLimit("addEmail", session.user.id);

  return inTransaction(async (client) => {
    if (wantsPassword) {
      const current = await oneOrNull<{ password_hash: string | null }>(
        client,
        "SELECT password_hash FROM users WHERE id = $1 FOR UPDATE",
        [session.user.id],
      );
      // An account born from Google / Apple has no password yet: its first one needs no current one.
      if (!current || (current.password_hash !== null && !(await verifyPassword(body.currentPassword, current.password_hash)))) {
        throw new ApiError(403, "invalid_current_password", "Senha atual incorreta.");
      }
    }
    if (wantsName) {
      await client.query("UPDATE users SET display_name = $2, updated_at = now() WHERE id = $1", [session.user.id, name]);
    }
    if (wantsEmail) {
      // Typed, not proven (there is no mail channel): it stays unverified until a provider vouches for it.
      const added = await client.query(
        `UPDATE users SET email = $2, email_normalized = $3, email_verified_at = NULL, updated_at = now()
          WHERE id = $1 AND email_normalized IS NULL`,
        [session.user.id, email.email, email.normalized],
      );
      if (!added.rowCount) throw emailLocked();
    }
    if (wantsPassword) {
      await client.query(
        "UPDATE users SET password_hash = $2, password_changed_at = now(), updated_at = now() WHERE id = $1",
        [session.user.id, newPasswordHash],
      );
      await client.query(
        "UPDATE sessions SET revoked_at = now(), revoke_reason = 'password_change' WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL",
        [session.user.id, session.id],
      );
    }
    const account = await oneOrNull<UserRow>(
      client,
      `SELECT id, display_name, username, email, password_hash, platform_admin FROM users WHERE id = $1`,
      [session.user.id],
    );
    if (!account) throw new Error("User row vanished during account update.");
    return { user: publicUser(account) };
  }).catch((error: unknown) => {
    const violation = error as { code?: string; constraint?: string };
    if (violation.code === "23505" && violation.constraint === "users_email_normalized_uidx") {
      throw new ApiError(409, "email_taken", "Esse e-mail já está em uso.");
    }
    throw error;
  });
}

/**
 * Finds who inherits a group when its sole owner leaves: the longest-tenured
 * active admin, or — if there is none — the longest-tenured active
 * participant (who becomes owner directly; there is no separate "promote to
 * admin first" step). Only called for a group that `other_members > 0`
 * already guaranteed has someone else to hand it to.
 */
async function findOwnershipSuccessor(
  client: PoolClient,
  groupId: string,
  departingUserId: string,
): Promise<string> {
  const successor = await oneOrNull<{ user_id: string }>(
    client,
    `SELECT user_id FROM group_members
      WHERE group_id = $1 AND removed_at IS NULL AND user_id <> $2
      ORDER BY (role = 'admin') DESC, joined_at ASC
      LIMIT 1`,
    [groupId, departingUserId],
  );
  if (!successor) throw new ApiError(500, "internal_error", "Não foi possível encontrar quem herda o grupo.");
  return successor.user_id;
}

/**
 * Reversible "deactivate account": the person is signed out everywhere and their
 * content is hidden from the normal experience, but nothing is destroyed. They
 * log back in and reactivate whenever they want. Kept apart from `disabled_at`
 * (an admin ban) so a returning user reactivates without lifting a ban.
 */
export async function deactivateOwnAccount(session: SessionContext): Promise<{ setCookie: string }> {
  await inTransaction(async (client) => {
    await client.query(
      "UPDATE users SET deactivated_at = now(), updated_at = now() WHERE id = $1 AND deactivated_at IS NULL",
      [session.user.id],
    );
    await client.query(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'account_deactivated' WHERE user_id = $1 AND revoked_at IS NULL",
      [session.user.id],
    );
    console.warn("auth.deactivateAccount", { userId: session.user.id });
  });
  return { setCookie: clearSessionCookie() };
}

export async function reactivateOwnAccount(session: SessionContext): Promise<{ user: AuthenticatedUser }> {
  return inTransaction(async (client) => {
    await client.query(
      "UPDATE users SET deactivated_at = NULL, updated_at = now() WHERE id = $1",
      [session.user.id],
    );
    const account = await oneOrNull<UserRow & { deactivated_at: Date | null }>(
      client,
      "SELECT id, display_name, username, email, password_hash, platform_admin, deactivated_at FROM users WHERE id = $1",
      [session.user.id],
    );
    if (!account) throw new ApiError(404, "not_found", "Conta não encontrada.");
    return { user: publicUser(account) };
  });
}

/** What "delete permanently" will do — shown to the person before they confirm. */
export async function accountDeletionPreview(session: SessionContext): Promise<{
  ownedGroups: Array<{ name: string; members: number; willTransfer: boolean }>;
  memberships: number;
  publishedChallenges: number;
}> {
  return withClient(async (client) => {
    const owned = await client.query<{ name: string; other_members: number; kind: string }>(
      // No `deleted_at` filter: `deleteOwnAccount` also processes groups already
      // in this person's own bin (only the owner can purge one), so the preview
      // must list them too.
      `SELECT g.name, g.kind,
              (SELECT count(*)::int FROM group_members m WHERE m.group_id=g.id AND m.removed_at IS NULL AND m.user_id<>$1) AS other_members
         FROM groups g JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=$1 AND gm.role='owner' AND gm.removed_at IS NULL
        WHERE g.kind='standard'`,
      [session.user.id],
    );
    const memberships = await oneOrNull<{ count: number }>(client,
      "SELECT count(*)::int AS count FROM group_members WHERE user_id=$1 AND removed_at IS NULL", [session.user.id]);
    const published = await oneOrNull<{ count: number }>(client,
      `SELECT count(DISTINCT c.id)::int AS count FROM challenges c
         JOIN challenge_participants cp ON cp.challenge_id=c.id AND cp.user_id=$1
        WHERE c.results_published_at IS NOT NULL AND c.deleted_at IS NULL`, [session.user.id]);
    return {
      ownedGroups: owned.rows.map((g) => ({ name: g.name, members: g.other_members + 1, willTransfer: g.other_members > 0 })),
      memberships: memberships?.count ?? 0,
      publishedChallenges: published?.count ?? 0,
    };
  });
}

/**
 * Irreversible account removal (docs/architecture.md › Lixeira e recuperação). Requires the password. Leaves no
 * orphan: the hidden personal workspace and any solo-owned standard group are
 * **physically purged**; a co-owned group transfers to its longest-tenured
 * admin/member; contributions in surviving groups stay but anonymised (the
 * "Quem já saiu" path), and the user's published showcases in those groups are
 * unpublished. The `users` row is kept, scrubbed of PII and disabled — a hard
 * `DELETE FROM users` is impossible against the `RESTRICT` FKs on entries/audit.
 */
export async function deleteOwnAccount(
  session: SessionContext,
  body: Record<string, unknown>,
): Promise<{ setCookie: string }> {
  await inTransaction(async (client) => {
    const account = await oneOrNull<{ password_hash: string | null; username_normalized: string }>(
      client, "SELECT password_hash, username_normalized FROM users WHERE id = $1 FOR UPDATE", [session.user.id],
    );
    // Without a password (a Google / Apple account) the person confirms by typing their username instead.
    const confirmed = account && (account.password_hash === null
      ? typeof body.password === "string" && body.password.trim().replace(/^@/u, "").toLowerCase() === account.username_normalized
      : await verifyPassword(body.password, account.password_hash));
    if (!confirmed) {
      throw new ApiError(403, "invalid_password", account?.password_hash === null ? "Nome de usuário incorreto." : "Senha incorreta.");
    }

    // Groups already in this person's own bin are included on purpose: only the
    // owner may purge one, so leaving them behind would strand content with an
    // owner who can no longer sign in.
    const ownedGroups = await client.query<{ id: string; kind: string; other_members: number }>(
      `SELECT g.id, g.kind,
              (SELECT count(*)::int FROM group_members m
                WHERE m.group_id = g.id AND m.removed_at IS NULL AND m.user_id <> $1) AS other_members
         FROM groups g
         JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = $1 AND gm.role = 'owner' AND gm.removed_at IS NULL`,
      [session.user.id],
    );

    let purgedGroups = 0;
    let transferredGroups = 0;
    for (const group of ownedGroups.rows) {
      if (group.kind === "personal" || group.other_members === 0) {
        await purgeGroupRows(client, group.id);
        purgedGroups += 1;
        continue;
      }
      const successorId = await findOwnershipSuccessor(client, group.id, session.user.id);
      await client.query(
        "UPDATE group_members SET role = 'participant' WHERE group_id = $1 AND user_id = $2 AND removed_at IS NULL",
        [group.id, session.user.id],
      );
      await client.query("UPDATE group_members SET role = 'owner' WHERE group_id = $1 AND user_id = $2", [group.id, successorId]);
      await client.query("UPDATE groups SET owner_user_id = $2, updated_at = now() WHERE id = $1", [group.id, successorId]);
      await client.query(
        `INSERT INTO audit_events
          (id, group_id, challenge_id, actor_user_id, action, entity_type, entity_id, before, after, metadata, created_at)
         VALUES ($1,$2,NULL,$3,'group.ownership_transferred','group',$2,$4::jsonb,$5::jsonb,'{"reason":"account_deleted"}'::jsonb,now())`,
        [crypto.randomUUID(), group.id, session.user.id, JSON.stringify({ ownerUserId: session.user.id }), JSON.stringify({ ownerUserId: successorId })],
      );
      transferredGroups += 1;
    }

    // In every group that survives, nothing of theirs stays: their answers and their place in each
    // challenge are erased, the same as leaving or being banned (rankings and showcases are computed
    // live, so they simply stop counting them).
    const memberships = await client.query<{ group_id: string }>("SELECT group_id FROM group_members WHERE user_id = $1", [session.user.id]);
    for (const membership of memberships.rows) await purgeMemberFromGroup(client, membership.group_id, session.user.id);
    await client.query(
      "UPDATE group_members SET removed_at = now() WHERE user_id = $1 AND removed_at IS NULL",
      [session.user.id],
    );
    await client.query(
      "UPDATE challenge_participants SET removed_at = now() WHERE user_id = $1 AND removed_at IS NULL",
      [session.user.id],
    );
    // Scrub every piece of PII, including the login identifiers and the
    // password. The row stays (FK RESTRICT on entries/audit) but holds nothing
    // personal and cannot be signed into.
    await client.query(
      `UPDATE users
          SET deleted_at = now(), disabled_at = now(), deactivated_at = NULL,
              display_name = 'Conta removida', email = NULL, email_normalized = NULL,
              username = 'removida_' || substr(replace(id, '-', ''), 1, 16),
              username_normalized = 'removida_' || substr(replace(id, '-', ''), 1, 16),
              password_hash = 'ACCOUNT-DELETED', email_verified_at = NULL, updated_at = now()
        WHERE id = $1`,
      [session.user.id],
    );
    // The Google / Apple links go too: signing in with them again starts a brand new account.
    await client.query("DELETE FROM user_identities WHERE user_id = $1", [session.user.id]);
    await client.query("DELETE FROM oauth_pending WHERE link_user_id = $1", [session.user.id]);
    await client.query(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'account_deleted' WHERE user_id = $1 AND revoked_at IS NULL",
      [session.user.id],
    );
    await writeSystemAudit(client, null, "account.deleted", "account", session.user.id, {
      purgedGroups, transferredGroups,
    });
    console.warn("auth.deleteAccount", { userId: session.user.id, purgedGroups, transferredGroups });
  });

  return { setCookie: clearSessionCookie() };
}

export async function sessionFromToken(rawToken: string | null): Promise<SessionContext | null> {
  if (!rawToken) return null;

  let tokenHash: string;
  try {
    tokenHash = await hashToken(rawToken);
  } catch {
    return null;
  }

  return withClient(async (client) => {
    const row = await oneOrNull<SessionRow>(
      client,
      `SELECT s.id AS session_id, s.last_seen_at, u.id, u.display_name, u.username, u.email, u.password_hash,
              u.platform_admin, u.deactivated_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
          AND u.disabled_at IS NULL`,
      [tokenHash],
    );
    if (!row) return null;
    // "Last seen" only needs to be roughly right. Deciding staleness from the row we just read spares every
    // request a database round trip that, nearly always, would have matched nothing.
    if (Date.now() - new Date(row.last_seen_at).getTime() > SESSION_TOUCH_INTERVAL_MS) {
      await client.query(
        `UPDATE sessions SET last_seen_at = now()
          WHERE id = $1 AND last_seen_at < now() - interval '15 minutes'`,
        [row.session_id],
      );
    }
    return { id: row.session_id, rawToken, user: publicUser(row) };
  });
}

export async function sessionFromRequest(request: Request): Promise<SessionContext | null> {
  return sessionFromToken(cookieValue(request, SESSION_COOKIE_NAME));
}

export async function requireSession(
  request: Request,
  options: { allowDeactivated?: boolean } = {},
): Promise<SessionContext> {
  const session = await sessionFromRequest(request);
  if (!session) throw new ApiError(401, "unauthenticated", "Entre na sua conta para continuar.");
  // A deactivated account reads nothing private — only `bootstrap` (which uses
  // `sessionFromRequest` directly) and the reactivate / logout routes still
  // resolve, to let the person come back.
  if (session.user.deactivated && !options.allowDeactivated) {
    throw new ApiError(403, "account_deactivated", "Sua conta está desativada. Reative-a para continuar.");
  }
  return session;
}

export async function requireMutationSession(
  request: Request,
  options: { allowDeactivated?: boolean } = {},
): Promise<SessionContext> {
  requireMutationOrigin(request);
  const session = await requireSession(request, options);
  if (!(await verifyCsrfToken(session.rawToken, request.headers.get("x-csrf-token")))) {
    throw new ApiError(403, "invalid_csrf", "Token de segurança inválido.");
  }
  await rateLimitWrites(session.user.id);
  return session;
}

/** Read-only platform-admin gate: 404 (not 403) so the console stays invisible. */
export async function requirePlatformAdminSession(request: Request): Promise<SessionContext> {
  const session = await sessionFromRequest(request);
  if (!session?.user.platformAdmin || session.user.deactivated) {
    throw new ApiError(404, "not_found", "Recurso não encontrado.");
  }
  return session;
}

/** Mutating platform-admin gate: origin + CSRF + the flag. */
export async function requirePlatformAdminMutation(request: Request): Promise<SessionContext> {
  const session = await requireMutationSession(request);
  if (!session.user.platformAdmin || session.user.deactivated) {
    throw new ApiError(404, "not_found", "Recurso não encontrado.");
  }
  return session;
}

export async function logoutSession(session: SessionContext): Promise<string> {
  await withClient(async (client) => {
    await client.query(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'logout' WHERE id = $1 AND revoked_at IS NULL",
      [session.id],
    );
  });
  return clearSessionCookie();
}

export async function csrfForSession(session: SessionContext): Promise<string> {
  return deriveCsrfToken(session.rawToken);
}

async function groupRole(userId: string, groupId: string, client?: PoolClient): Promise<GroupRole | null> {
  const work = async (activeClient: PoolClient) => {
    const row = await oneOrNull<{ role: GroupRole }>(
      activeClient,
      `SELECT gm.role FROM group_members gm
         JOIN groups g ON g.id = gm.group_id
        WHERE gm.group_id = $1 AND gm.user_id = $2 AND gm.removed_at IS NULL
          AND (g.kind = 'standard' OR (g.kind = 'personal' AND g.owner_user_id = $2))`,
      [groupId, userId],
    );
    return row?.role ?? null;
  };
  return client ? work(client) : withClient(work);
}

export async function requireGroupRole(
  userId: string,
  groupId: string,
  allowed: readonly GroupRole[],
  client?: PoolClient,
): Promise<GroupRole> {
  const role = await groupRole(userId, groupId, client);
  if (!role) throw new ApiError(404, "not_found", "Grupo não encontrado.");
  if (!allowed.includes(role)) throw new ApiError(403, "forbidden", "Você não pode executar esta ação.");
  return role;
}
