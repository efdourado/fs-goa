import type { PoolClient } from "pg";
import { requireGroupRole, type SessionContext } from "../../auth";
import { getPool, inTransaction, oneOrNull, withClient } from "../../db";
import { challengeAccess, writeAudit } from "../../goa-domain";
import { ApiError, stringValue } from "../../http";
import { assertUnder, LIMITS } from "../../limits";
import { ensurePersonalWorkspace } from "../domain/challenges";
import { parseRuleSections } from "../domain/rules";
import { copyChallengeStructure } from "./copy";
import { describeChallengeLibrary, linkCopyLibrary } from "./libraries";
import { buildChallengeDetail, type DetailChallengeRow } from "./detail";
import { isRecipeKey, RECIPES } from "./recipes";
import { maskShowcaseIdentities, resultForChallenge } from "./results";
import { publicStoryInput } from "./public-story";

/**
 * Templates are ordinary challenges that a platform admin has flagged for the
 * public gallery (`published_as_template_at`). The gallery and the detail view
 * are read-only projections — never entries, participants, results, or the group
 * they live in — and anyone, signed in or not, can read them.
 */

interface TemplateRow {
  id: string;
  title: string;
  description: string | null;
  summary: string | null;
  rules: string | null;
  rule_sections: unknown;
  start_date: string | null;
  end_date: string | null;
  published_as_template_at: Date;
  template_featured_at: Date | null;
  submission_mode: "item" | "daily" | "free" | null;
  field_count: number;
  item_count: number;
  metric_count: number;
  participant_count: number;
}

function ruleCount(row: Pick<TemplateRow, "rule_sections" | "rules">): number {
  return parseRuleSections(row.rule_sections, row.rules).length;
}

export async function listTemplates() {
  return withClient(async (client) => {
    const rows = await client.query<TemplateRow>(
      // The gallery blurb is the showcase summary — the one the challenge admin
      // curates below the headline in the Vitrine tab — falling back to the
      // plain description (in JS below) when there is no showcase yet.
      `SELECT c.id, c.title, c.description,
              (SELECT rb.body_snapshot FROM result_blocks rb
                WHERE rb.challenge_id = c.id AND rb.kind = 'text' AND rb.heading = 'summary'
                  AND rb.body_snapshot <> '' LIMIT 1) AS summary,
              c.rules, c.rule_sections, c.start_date::text AS start_date,
              c.end_date::text AS end_date, c.published_as_template_at, c.template_featured_at,
              (SELECT et.submission_mode FROM entry_types et
                WHERE et.challenge_id = c.id AND et.archived_at IS NULL
                ORDER BY (et.purpose = 'expectation'), et.created_at LIMIT 1) AS submission_mode,
              (SELECT count(*)::int FROM challenge_fields f
                WHERE f.challenge_id = c.id AND f.archived_at IS NULL) AS field_count,
              (SELECT count(*)::int FROM challenge_items i
                WHERE i.challenge_id = c.id AND i.archived_at IS NULL) AS item_count,
              (SELECT count(*)::int FROM challenge_metrics m
                WHERE m.challenge_id = c.id AND m.archived_at IS NULL) AS metric_count,
              (SELECT count(*)::int FROM challenge_participants cp
                WHERE cp.challenge_id = c.id AND cp.removed_at IS NULL) AS participant_count
         FROM challenges c
         JOIN groups g ON g.id = c.group_id AND g.deleted_at IS NULL AND g.archived_at IS NULL
        WHERE c.published_as_template_at IS NOT NULL AND c.deleted_at IS NULL
          AND c.recipe_key = ANY($1::text[])
        ORDER BY c.published_as_template_at DESC`,
      [Object.keys(RECIPES)],
    );
    return {
      templates: rows.rows.map((row) => ({
        id: row.id,
        title: row.title,
        summary: row.summary ?? row.description ?? null,
        submissionMode: row.submission_mode ?? "free",
        ruleCount: ruleCount(row),
        fieldCount: row.field_count,
        itemCount: row.item_count,
        metricCount: row.metric_count,
        participantCount: row.participant_count,
        publishedAt: row.published_as_template_at.toISOString(),
        featuredAt: row.template_featured_at?.toISOString() ?? null,
      })),
    };
  });
}

/**
 * A published template rendered as the same read-only `ChallengeDetail` the
 * in-app challenge screen consumes — spotlight header, rules, schedule, and the
 * Results tab. Public: no session. Privacy — never the origin group's members
 * (`participants: []`); the Results showcase is computed live from the
 * curated `result_blocks` and masked the same way as the `/results/<token>`
 * link (`maskShowcaseIdentities`) — a template being public doesn't need its
 * own separate "publish results" step, since being listed in the gallery is
 * already the deliberate public act. Fails closed: if the masking pass can't
 * be completed, this serves 404 rather than risk unmasked data.
 */
export async function getTemplatePreview(challengeId: string) {
  return withClient(async (client) => {
    const row = await oneOrNull<DetailChallengeRow & { template_featured_at: Date | null }>(
      client,
      `SELECT c.id, c.group_id, c.title, c.description, c.rules, c.rule_sections, c.tracking_settings,
              c.start_date::text AS start_date, c.end_date::text AS end_date,
              c.status, c.kind, c.recipe_key, g.kind AS group_kind, c.results_anon,
              c.show_schedule, c.published_as_template_at, c.time_zone,
              c.template_featured_at
         FROM challenges c
         JOIN groups g ON g.id = c.group_id AND g.deleted_at IS NULL AND g.archived_at IS NULL
        WHERE c.id = $1 AND c.published_as_template_at IS NOT NULL AND c.deleted_at IS NULL
          AND c.recipe_key = ANY($2::text[])`,
      [challengeId, Object.keys(RECIPES)],
    );
    if (!row) throw new ApiError(404, "not_found", "Modelo não encontrado.");

    // Everything below only reads, so what doesn't depend on something else goes out together on the pool.
    const reader = getPool() as unknown as PoolClient;
    const [publishedResult, publicStory, library] = await Promise.all([
      row.status === "closed"
        ? resultForChallenge(reader, row.id, undefined, { liveRankings: true })
          .then(async (result) => (await maskShowcaseIdentities(reader, row.id, result, row.results_anon === true)).result as unknown)
          .catch(() => null)
        : Promise.resolve(null),
      // A finished (or living-list) template also carries its thread — the same public-safe story as a results link.
      row.status === "closed" || row.kind === "list" ? publicStoryInput(reader, row, reader).catch(() => null) : Promise.resolve(null),
      // What a copy of it draws from (named, never its items), so the copy dialog can ask where its items go.
      describeChallengeLibrary(reader, row),
    ]);
    const detail = await buildChallengeDetail(
      client,
      row,
      { userId: null, role: null, isParticipant: false },
      { participants: [], result: publishedResult, reader },
    );
    return {
      ...detail, templateFeatured: row.template_featured_at !== null, publicStory,
      templateLibrary: library ? { kind: library.kind, source: library.source, label: library.label } : null,
    };
  });
}

export async function setChallengeTemplate(
  session: SessionContext,
  challengeId: string,
) {
  if (!session.user.platformAdmin) {
    throw new ApiError(403, "forbidden", "Somente a administração da plataforma publica modelos.");
  }
  return inTransaction(async (client) => {
    const access = await challengeAccess(session.user.id, challengeId, client, true);
    if (!access.canManage) {
      throw new ApiError(403, "forbidden", "Você precisa administrar este desafio.");
    }
    if (!isRecipeKey(access.challenge.recipe_key)) {
      throw new ApiError(
        409,
        "legacy_recipe_read_only",
        "Desafios antigos continuam disponíveis para consulta, mas não podem virar novos modelos.",
      );
    }
    const updated = await oneOrNull<{ published_as_template_at: Date | null }>(
      client,
      `UPDATE challenges
          SET published_as_template_at = COALESCE(published_as_template_at, now()),
              updated_at = now()
        WHERE id = $1
      RETURNING published_as_template_at`,
      [challengeId],
    );
    await writeAudit(
      client,
      access.challenge.group_id,
      challengeId,
      session.user.id,
      "challenge.template_published",
      "challenge",
      challengeId,
      null,
      null,
    );
    return {
      id: challengeId,
      publishedAsTemplate: true,
      publishedAt: updated?.published_as_template_at?.toISOString() ?? null,
    };
  });
}

export async function unpublishChallengeTemplate(session: SessionContext, challengeId: string) {
  if (!session.user.platformAdmin) {
    throw new ApiError(403, "forbidden", "Somente a administração da plataforma publica modelos.");
  }
  return inTransaction(async (client) => {
    const access = await challengeAccess(session.user.id, challengeId, client, true);
    if (!access.canManage) {
      throw new ApiError(403, "forbidden", "Você precisa administrar este desafio.");
    }
    await client.query(
      `UPDATE challenges SET published_as_template_at = NULL, template_featured_at = NULL, updated_at = now()
        WHERE id = $1`,
      [challengeId],
    );
    await writeAudit(
      client,
      access.challenge.group_id,
      challengeId,
      session.user.id,
      "challenge.template_unpublished",
      "challenge",
      challengeId,
    );
    return { id: challengeId, publishedAsTemplate: false };
  });
}

export async function duplicateTemplate(
  session: SessionContext,
  challengeId: string,
  body: Record<string, unknown>,
) {
  // `target: "personal"` copies into the caller's own space (made on first use) instead of a group.
  const personal = body.target === "personal";
  const targetGroupId = personal
    ? await ensurePersonalWorkspace(session.user.id)
    : stringValue(body, "targetGroupId", { min: 1, max: 100 })!;
  return inTransaction(async (client) => {
    const template = await oneOrNull<{ id: string; group_id: string; title: string; recipe_key: string | null }>(
      client,
      `SELECT id, group_id, title, recipe_key FROM challenges
        WHERE id = $1 AND published_as_template_at IS NOT NULL AND deleted_at IS NULL
        FOR UPDATE`,
      [challengeId],
    );
    if (!template) throw new ApiError(404, "not_found", "Modelo não encontrado.");
    if (!isRecipeKey(template.recipe_key)) {
      throw new ApiError(409, "legacy_recipe_read_only", "Este modelo antigo não pode criar um novo desafio.");
    }

    await requireGroupRole(session.user.id, targetGroupId, ["owner", "admin"], client);
    const targetGroup = await oneOrNull<{ id: string }>(
      client,
      `SELECT id FROM groups
        WHERE id = $1 AND archived_at IS NULL AND deleted_at IS NULL
          AND (kind = 'standard' OR (kind = 'personal' AND owner_user_id = $2))
        FOR UPDATE`,
      [targetGroupId, session.user.id],
    );
    if (!targetGroup) throw new ApiError(404, "not_found", "Grupo de destino não encontrado.");

    const targetCount = await oneOrNull<{ count: number }>(
      client,
      "SELECT count(*)::int AS count FROM challenges WHERE group_id = $1 AND deleted_at IS NULL",
      [targetGroupId],
    );
    assertUnder(
      targetCount?.count ?? 0,
      LIMITS.challengesPerGroup,
      "challenge_limit",
      `O grupo de destino atingiu o limite de ${LIMITS.challengesPerGroup} desafios.`,
    );

    const title = stringValue(body, "title", { max: 160, optional: true }) ?? template.title;
    const { id: targetId, status } = await copyChallengeStructure(
      client,
      template.id,
      targetGroupId,
      session.user.id,
      title,
    );
    await linkCopyLibrary(client, { id: targetId, group_id: targetGroupId }, body, await describeChallengeLibrary(client, template), session.user.id);
    await client.query(
      `INSERT INTO challenge_duplications
        (source_group_id,target_group_id,source_challenge_id,target_challenge_id,copied_by_user_id,created_at)
       VALUES ($1,$2,$3,$4,$5,now())`,
      [template.group_id, targetGroupId, template.id, targetId, session.user.id],
    );
    await writeAudit(
      client,
      targetGroupId,
      targetId,
      session.user.id,
      "challenge.duplicated",
      "challenge",
      targetId,
      null,
      { sourceChallengeId: template.id, fromTemplate: true, targetGroupId },
    );
    return { id: targetId, challengeId: targetId, groupId: targetGroupId, status };
  });
}

/**
 * Puts a published template on the public front page, or takes it off. Platform admins only — the same people
 * who publish templates. The front page leads with the two most recently featured.
 */
/** How many featured templates lead the front page (`pickFrontPage` shows the same number). */
export const FRONT_PAGE_SLOTS = 2;

export async function setTemplateFeatured(session: SessionContext, challengeId: string, body: Record<string, unknown>) {
  if (!session.user.platformAdmin) {
    throw new ApiError(403, "forbidden", "Somente a administração da plataforma destaca modelos.");
  }
  if (typeof body.featured !== "boolean") throw new ApiError(400, "invalid_request", "`featured` deve ser booleano.");
  const featured = body.featured;
  return inTransaction(async (client) => {
    const updated = await oneOrNull<{ group_id: string; template_featured_at: Date | null }>(
      client,
      `UPDATE challenges
          SET template_featured_at = CASE WHEN $2 THEN now() ELSE NULL END, updated_at = now()
        WHERE id = $1 AND published_as_template_at IS NOT NULL AND deleted_at IS NULL
      RETURNING group_id, template_featured_at`,
      [challengeId, featured],
    );
    if (!updated) throw new ApiError(404, "not_found", "Modelo não encontrado.");
    await writeAudit(
      client,
      updated.group_id,
      challengeId,
      session.user.id,
      featured ? "challenge.template_featured" : "challenge.template_unfeatured",
      "challenge",
      challengeId,
      null,
      null,
    );
    if (featured) {
      // The front page has room for FRONT_PAGE_SLOTS: featuring one takes the mark off whatever falls out of it,
      // so a template is only ever "featured" while it's really on the front page.
      const bumped = await client.query<{ id: string; group_id: string }>(
        `UPDATE challenges SET template_featured_at = NULL, updated_at = now()
          WHERE template_featured_at IS NOT NULL
            AND id NOT IN (SELECT id FROM challenges WHERE template_featured_at IS NOT NULL
                            ORDER BY template_featured_at DESC LIMIT $1)
        RETURNING id, group_id`,
        [FRONT_PAGE_SLOTS],
      );
      for (const row of bumped.rows) {
        await writeAudit(client, row.group_id, row.id, session.user.id, "challenge.template_unfeatured", "challenge", row.id, null, null);
      }
    }
    return { id: challengeId, featured, featuredAt: updated.template_featured_at?.toISOString() ?? null };
  });
}
