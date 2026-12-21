import type { PoolClient } from "pg";
import { requireGroupRole, type SessionContext } from "../../auth";
import { inTransaction, oneOrNull, withClient } from "../../db";
import { ApiError, stringValue } from "../../http";
import { generateOpaqueToken, hashToken } from "../../security";
import { writeAudit } from "./audit";
import { assertUnderMembershipCap, lockGroupMemberships } from "./group-membership-cap";
import { assertGroupHasCapacity, settlePendingGroupInvite } from "./groups";
import { LIMITS } from "../../limits";
import { integerValue, publicId } from "./shared";

type InviteKind = "group" | "challenge";
type InviteStatus = "valid" | "expired" | "revoked" | "exhausted" | "closed";
/** What the link means for the person opening it: its own state, or where they already stand in the group. */
type ViewerInviteStatus = InviteStatus | "member" | "participant" | "full";

/**
 * A dead link (expired, switched off, used up) still says why for a month, then it is forgotten: the row is
 * deleted and the address reads like any random one ("this link doesn't lead anywhere").
 */
const DEAD_INVITE_RETENTION_DAYS = 30;
const DEAD_INVITE_RETENTION_MS = DEAD_INVITE_RETENTION_DAYS * 86_400_000;
type ChallengeStatus = "draft" | "active" | "closed";

interface ChallengeTarget {
  id: string;
  title: string;
  status: ChallengeStatus;
}

export async function createInvite(
  session: SessionContext,
  groupId: string,
  body: Record<string, unknown>,
) {
  const expiresInDays = integerValue(body.expiresInDays, 7, 1, 30);
  const maxUses = integerValue(body.maxUses, 1, 1, 100);
  const challengeId = body.challengeId === undefined || body.challengeId === null || body.challengeId === ""
    ? null
    : stringValue(body, "challengeId", { max: 100 })!;
  // The dialog's "New link" (or a change to what the link opens) replaces the link it showed: the old one stops.
  const replacesInviteId = typeof body.replacesInviteId === "string" && body.replacesInviteId ? body.replacesInviteId.slice(0, 100) : null;
  return inTransaction(async (client) => {
    await requireGroupRole(session.user.id, groupId, ["owner", "admin"], client);
    const group = await oneOrNull<{ id: string; name: string }>(
      client,
      `SELECT id, name FROM groups
        WHERE id = $1 AND kind = 'standard'
          AND archived_at IS NULL AND deleted_at IS NULL`,
      [groupId],
    );
    if (!group) throw new ApiError(404, "not_found", "Grupo não encontrado.");

    const challenge = challengeId
      ? await oneOrNull<ChallengeTarget>(
          client,
          `SELECT id, title, status FROM challenges
            WHERE id = $1 AND group_id = $2 AND deleted_at IS NULL
            FOR UPDATE`,
          [challengeId, groupId],
        )
      : null;
    if (challengeId && !challenge) throw new ApiError(404, "not_found", "Desafio não encontrado.");
    if (challenge && challenge.status !== "active") {
      throw new ApiError(
        409,
        "challenge_not_active",
        challenge.status === "closed"
          ? "Não é possível convidar participantes para um desafio encerrado."
          : "Ative o desafio antes de convidar participantes para ele.",
      );
    }

    if (replacesInviteId) {
      await client.query(
        `UPDATE group_invites SET revoked_at = now()
          WHERE id = $1 AND group_id = $2 AND created_by_user_id = $3 AND revoked_at IS NULL`,
        [replacesInviteId, groupId, session.user.id],
      );
    }
    // Housekeeping while we're here: the group's links dead for over a month are forgotten.
    await client.query(
      `DELETE FROM group_invites
        WHERE group_id = $1 AND LEAST(COALESCE(revoked_at, expires_at), expires_at) < now() - make_interval(days => $2)`,
      [groupId, DEAD_INVITE_RETENTION_DAYS],
    );

    const rawToken = generateOpaqueToken();
    const tokenHash = await hashToken(rawToken);
    const id = publicId();
    const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000);
    await client.query(
      `INSERT INTO group_invites
        (id, group_id, token_hash, role, created_by_user_id, max_uses, use_count, expires_at, created_at)
       VALUES ($1, $2, $3, 'participant', $4, $5, 0, $6, now())`,
      [id, groupId, tokenHash, session.user.id, maxUses, expiresAt],
    );
    if (challenge) {
      await client.query(
        `INSERT INTO invite_challenge_targets (invite_id, group_id, challenge_id, created_at)
         VALUES ($1, $2, $3, now())`,
        [id, groupId, challenge.id],
      );
    }
    const kind: InviteKind = challenge ? "challenge" : "group";
    await writeAudit(client, groupId, challenge?.id ?? null, session.user.id, "invite.created", "group_invite", id, null, {
      kind,
      expiresAt: expiresAt.toISOString(),
      maxUses,
    });
    return {
      id,
      token: rawToken,
      kind,
      groupId: group.id,
      groupName: group.name,
      challengeId: challenge?.id ?? null,
      challengeTitle: challenge?.title ?? null,
      expiresAt: expiresAt.toISOString(),
      maxUses,
    };
  });
}

interface InviteRow {
  id: string;
  group_id: string;
  group_name: string;
  invited_by: string;
  created_by_user_id: string;
  role: "participant" | "admin";
  max_uses: number;
  use_count: number;
  expires_at: Date;
  revoked_at: Date | null;
  challenge_id: string | null;
  challenge_title: string | null;
  challenge_status: ChallengeStatus | null;
}

async function inviteByToken(token: string, client: PoolClient, lock = false): Promise<InviteRow | null> {
  let tokenHash: string;
  try {
    tokenHash = await hashToken(token);
  } catch {
    return null;
  }
  return oneOrNull<InviteRow>(
    client,
    `SELECT gi.id, gi.group_id, g.name AS group_name, u.display_name AS invited_by,
            gi.created_by_user_id, gi.role, gi.max_uses, gi.use_count, gi.expires_at,
            gi.revoked_at, ict.challenge_id, c.title AS challenge_title,
            c.status AS challenge_status
       FROM group_invites gi
       JOIN groups g ON g.id = gi.group_id AND g.kind = 'standard'
        AND g.deleted_at IS NULL AND g.archived_at IS NULL
       JOIN users u ON u.id = gi.created_by_user_id
       LEFT JOIN invite_challenge_targets ict ON ict.invite_id = gi.id AND ict.group_id = gi.group_id
       LEFT JOIN challenges c ON c.id = ict.challenge_id AND c.group_id = ict.group_id
        AND c.deleted_at IS NULL
      WHERE gi.token_hash = $1${lock ? " FOR UPDATE OF gi" : ""}`,
    [tokenHash],
  );
}

function inviteStatus(invite: InviteRow): InviteStatus {
  if (invite.revoked_at) return "revoked";
  // A challenge invite is only good while its target is live: a deleted or
  // closed challenge (or one somehow back in draft) retires the invite.
  if (invite.challenge_id && (!invite.challenge_title || invite.challenge_status !== "active")) return "closed";
  if (invite.expires_at.getTime() <= Date.now()) return "expired";
  if (invite.use_count >= invite.max_uses) return "exhausted";
  return "valid";
}

/** A link dead for over a month answers like one that never existed. */
function isForgotten(invite: InviteRow): boolean {
  if (inviteStatus(invite) === "valid") return false;
  const deadSince = Math.min(invite.revoked_at?.getTime() ?? Infinity, invite.expires_at.getTime());
  return deadSince < Date.now() - DEAD_INVITE_RETENTION_MS;
}

interface ViewerStanding { member: boolean; participant: boolean; memberCount: number }

async function viewerStanding(client: PoolClient, invite: InviteRow, userId: string): Promise<ViewerStanding> {
  const row = await oneOrNull<ViewerStanding>(
    client,
    `SELECT
       EXISTS (SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2 AND removed_at IS NULL) AS member,
       EXISTS (SELECT 1 FROM challenge_participants WHERE challenge_id = $3 AND user_id = $2 AND removed_at IS NULL) AS participant,
       (SELECT count(*)::int FROM group_members WHERE group_id = $1 AND removed_at IS NULL) AS "memberCount"`,
    [invite.group_id, userId, invite.challenge_id],
  );
  return row ?? { member: false, participant: false, memberCount: 0 };
}

/** Where they already stand wins over the link's own state: "you're already in" beats "this link expired". */
function viewerStatus(invite: InviteRow, standing: ViewerStanding | null): ViewerInviteStatus {
  const status = inviteStatus(invite);
  if (standing?.member) {
    if (!invite.challenge_id) return "member";
    if (standing.participant) return "participant";
    // In the group but not yet in this challenge: the link still has something to give.
    return status;
  }
  if (status !== "valid") return status;
  if (standing && standing.memberCount >= LIMITS.membersPerGroup) return "full";
  return status;
}

function invitePayload(invite: InviteRow) {
  const kind: InviteKind = invite.challenge_id ? "challenge" : "group";
  return {
    kind,
    groupId: invite.group_id,
    groupName: invite.group_name,
    challengeId: invite.challenge_id,
    challengeTitle: invite.challenge_title,
  };
}

/** What's behind the link, said before anyone joins: the group's or challenge's own line and its few numbers. */
export interface InviteAbout {
  description: string | null;
  people: number;
  /** A challenge link's period and item count; a group link's running challenges. */
  startsOn: string | null;
  endsOn: string | null;
  items: number;
  challenges: number;
}

/** Only for a link that still opens (or someone already in): a dead link tells no more than its name. */
async function inviteAbout(client: PoolClient, invite: InviteRow): Promise<InviteAbout | null> {
  if (invite.challenge_id) {
    return oneOrNull<InviteAbout>(
      client,
      `SELECT c.description, c.start_date::text AS "startsOn", c.end_date::text AS "endsOn", 0 AS challenges,
              (SELECT count(*)::int FROM challenge_participants cp WHERE cp.challenge_id = c.id AND cp.removed_at IS NULL) AS people,
              (SELECT count(*)::int FROM challenge_items ci WHERE ci.challenge_id = c.id AND ci.archived_at IS NULL) AS items
         FROM challenges c WHERE c.id = $1 AND c.group_id = $2 AND c.deleted_at IS NULL`,
      [invite.challenge_id, invite.group_id],
    );
  }
  return oneOrNull<InviteAbout>(
    client,
    `SELECT g.description, NULL AS "startsOn", NULL AS "endsOn", 0 AS items,
            (SELECT count(*)::int FROM group_members gm WHERE gm.group_id = g.id AND gm.removed_at IS NULL) AS people,
            (SELECT count(*)::int FROM challenges c WHERE c.group_id = g.id AND c.status = 'active' AND c.deleted_at IS NULL) AS challenges
       FROM groups g WHERE g.id = $1`,
    [invite.group_id],
  );
}

export async function previewInvite(token: string, session: SessionContext | null = null) {
  return withClient(async (client) => {
    const invite = await inviteByToken(token, client);
    if (!invite || isForgotten(invite)) throw new ApiError(404, "invite_not_found", "Este link não leva a lugar nenhum.");
    const standing = session ? await viewerStanding(client, invite, session.user.id) : null;
    const status = viewerStatus(invite, standing);
    return {
      ...invitePayload(invite),
      about: status === "valid" || status === "member" || status === "participant" ? await inviteAbout(client, invite) : null,
      invitedBy: invite.invited_by,
      expiresAt: invite.expires_at.toISOString(),
      // The group to open from a dead challenge link, when they're in it.
      member: Boolean(standing?.member),
      accepted: status === "member" || status === "participant",
      status,
    };
  });
}

export async function acceptInvite(session: SessionContext, token: string) {
  return inTransaction(async (client) => {
    const invite = await inviteByToken(token, client, true);
    if (!invite || isForgotten(invite)) throw new ApiError(404, "invite_not_found", "Este link não leva a lugar nenhum.");
    const prior = await oneOrNull<{ invite_id: string }>(
      client,
      "SELECT invite_id FROM invite_redemptions WHERE invite_id = $1 AND user_id = $2",
      [invite.id, session.user.id],
    );
    if (prior) return { ...invitePayload(invite), about: await inviteAbout(client, invite), accepted: true, idempotent: true, alreadyMember: true };
    // Already where the link leads (an admin testing their own link, a member sent it twice): nothing to join,
    // and the link keeps its uses for the people it was meant for.
    const standing = await viewerStanding(client, invite, session.user.id);
    if (standing.member && (!invite.challenge_id || standing.participant)) {
      return { ...invitePayload(invite), about: await inviteAbout(client, invite), accepted: true, idempotent: true, alreadyMember: true };
    }

    if (invite.challenge_id) {
      const challenge = await oneOrNull<ChallengeTarget>(
        client,
        `SELECT id, title, status FROM challenges
          WHERE id = $1 AND group_id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
        [invite.challenge_id, invite.group_id],
      );
      invite.challenge_title = challenge?.title ?? null;
      invite.challenge_status = challenge?.status ?? null;
    }
    const status = inviteStatus(invite);
    if (status !== "valid") {
      const messages: Record<Exclude<InviteStatus, "valid">, string> = {
        expired: "Este link expirou.",
        revoked: "Este link foi desativado.",
        exhausted: "Este link já foi usado o número máximo de vezes.",
        closed: "Este desafio não está mais aberto a novas pessoas.",
      };
      throw new ApiError(410, `invite_${status}`, messages[status]);
    }

    await assertGroupHasCapacity(client, invite.group_id, session.user.id);
    const userIds = [session.user.id];
    await lockGroupMemberships(client, userIds);
    await assertUnderMembershipCap(client, userIds, { existingGroupId: invite.group_id });
    await client.query(
      `INSERT INTO group_members (group_id, user_id, role, added_by_user_id, joined_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (group_id, user_id) DO UPDATE SET
         removed_at = NULL,
         joined_at = CASE WHEN group_members.removed_at IS NULL THEN group_members.joined_at ELSE now() END,
         role = CASE WHEN group_members.role IN ('owner', 'admin') THEN group_members.role ELSE 'participant' END`,
      [invite.group_id, session.user.id, invite.role, invite.created_by_user_id],
    );
    await settlePendingGroupInvite(client, invite.group_id, session.user.id);
    if (invite.challenge_id) {
      await client.query(
        `INSERT INTO challenge_participants
          (challenge_id, group_id, user_id, added_by_user_id, joined_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (challenge_id, user_id) DO UPDATE SET
           removed_at = NULL,
           joined_at = CASE
             WHEN challenge_participants.removed_at IS NULL THEN challenge_participants.joined_at
             ELSE now()
           END,
           added_by_user_id = $4`,
        [invite.challenge_id, invite.group_id, session.user.id, invite.created_by_user_id],
      );
    }
    await client.query(
      "INSERT INTO invite_redemptions (invite_id, user_id, redeemed_at) VALUES ($1, $2, now())",
      [invite.id, session.user.id],
    );
    const consumed = await client.query(
      `UPDATE group_invites SET use_count = use_count + 1
        WHERE id = $1 AND revoked_at IS NULL AND expires_at > now() AND use_count < max_uses
        RETURNING id`,
      [invite.id],
    );
    if (!consumed.rowCount) throw new ApiError(409, "invite_consumed", "O convite acabou de atingir seu limite.");
    await writeAudit(
      client,
      invite.group_id,
      invite.challenge_id,
      session.user.id,
      "invite.accepted",
      "group_invite",
      invite.id,
      null,
      null,
      { kind: invite.challenge_id ? "challenge" : "group" },
    );
    return { ...invitePayload(invite), about: await inviteAbout(client, invite), accepted: true, idempotent: false, alreadyMember: false };
  });
}
