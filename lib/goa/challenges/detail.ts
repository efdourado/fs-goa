import type { PoolClient } from "pg";
import { parseProgressTracking, type ProgressTracking } from "../../progress-tracking";

import type { SessionContext } from "../../auth";
import { getPool, inTransaction, oneOrNull, withClient } from "../../db";
import { challengeAccess, dateRange, writeAudit } from "../../goa-domain";
import { ApiError, stringValue } from "../../http";
import { generateOpaqueToken, hashToken } from "../../security";
import {
  cardinalityOf,
  completionOf,
  entryTypesForChallenge,
  primaryOf,
  purposeOf,
  schedulePolicyOf,
  targetPolicyOf,
  usesRoundItems,
} from "./entry-types";
import { fieldsForChallenge } from "./fields";
import { challengeItemScores } from "./goa-score";
import { attributeValuesForItems } from "../catalog-attributes";
import { readChallengeLibraries } from "./libraries";
import { generateDailyCheckpoints } from "./items";
import { challengeRatingFieldIds } from "./rating";
import { metricsForChallenge, publicMetricsForChallenge, resultForChallenge } from "./results";
import { eventScheduleJson, scheduleVisibleSql } from "../domain/event-schedule";
import { parseRuleSections, rulesCompatibilityText } from "../domain/rules";
import { deleteCheckpointsHard } from "../hard-delete";

function windowStatus(
  challengeStatus: "draft" | "active" | "closed",
  opensAt: Date | null,
  dueAt: Date | null,
): "scheduled" | "open" | "past_due" | "closed" {
  if (challengeStatus === "closed") return "closed";
  const now = Date.now();
  if (opensAt && opensAt.getTime() > now) return "scheduled";
  if (dueAt && dueAt.getTime() <= now) return "past_due";
  return "open";
}

type ChallengeStatus = "draft" | "active" | "closed";

/**
 * The round's items (with their catalogue facts),
 * shaped for the client. Shared by the in-group detail and the public template
 * preview.
 */
async function detailItems(
  client: PoolClient,
  challengeId: string,
  status: ChallengeStatus,
  isPublic = false,
) {
  const result = await client.query<{
    id: string; title: string;
    position: number; opens_at: Date | null; due_at: Date | null; schedule_precision: "date" | "datetime";
    checkpoint_id: string | null;
    catalog_item_id: string | null; catalog_kind: string | null; catalog_title: string | null;
    catalog_author: string | null; catalog_year: number | null;
    catalog_main_genre: string | null; catalog_pages: number | null; catalog_runtime_minutes: number | null;
    scheduled_at: Date | null; scheduled_end_at: Date | null;
    scheduled_precision: "date" | "datetime"; scheduled_time_zone: string | null;
    revealed_at: Date | null; sealed_user_ids: string[] | null;
  }>(
    `SELECT i.id, i.title, i.position, i.opens_at, i.due_at, i.schedule_precision, i.checkpoint_id,
            i.catalog_item_id, ci.kind AS catalog_kind, ci.title AS catalog_title, ci.author AS catalog_author, ci.year AS catalog_year,
            ci.main_genre AS catalog_main_genre, ci.page_count AS catalog_pages, ci.runtime_minutes AS catalog_runtime_minutes,
            CASE WHEN ${scheduleVisibleSql("ci")} THEN ci.scheduled_at END AS scheduled_at,
            CASE WHEN ${scheduleVisibleSql("ci")} THEN ci.scheduled_end_at END AS scheduled_end_at,
            ci.scheduled_precision, ci.scheduled_time_zone,
            i.revealed_at,
            -- Who has answered a sealed (until_reveal) type for this item — ids only, never the value.
            (SELECT array_agg(DISTINCT se.participant_user_id) FROM entries se
               JOIN entry_types st ON st.id = se.entry_type_id AND st.visibility_policy = 'until_reveal'
              WHERE se.item_id = i.id AND se.deleted_at IS NULL AND se.participant_user_id IS NOT NULL) AS sealed_user_ids
       FROM challenge_items i
       LEFT JOIN catalog_items ci ON ci.id = i.catalog_item_id
      WHERE i.challenge_id = $1 AND i.archived_at IS NULL ORDER BY i.position`,
    [challengeId],
  );
  // Custom property values of each item's catalog entry — the item editor shows them in the
  // library's own terms. Never part of a public preview.
  const attributes = isPublic
    ? new Map<string, never[]>()
    : await attributeValuesForItems(client, result.rows.flatMap((row) => (row.catalog_item_id ? [row.catalog_item_id] : [])));
  return result.rows.map((item) => ({
    id: item.id, title: item.title,
    position: item.position,
    checkpointId: item.checkpoint_id ?? null,
    opensAt: item.opens_at?.toISOString() ?? null, dueAt: item.due_at?.toISOString() ?? null,
    schedulePrecision: item.schedule_precision,
    status: windowStatus(status, item.opens_at, item.due_at),
    revealedAt: item.revealed_at?.toISOString() ?? null,
    answeredUserIds: isPublic ? [] : item.sealed_user_ids ?? [],
    catalogItem: item.catalog_item_id
      ? {
          id: item.catalog_item_id,
          kind: item.catalog_kind,
          title: item.catalog_title ?? item.title,
          author: item.catalog_author,
          year: item.catalog_year,
          mainGenre: item.catalog_main_genre,
          pageCount: item.catalog_pages,
          runtimeMinutes: item.catalog_runtime_minutes,
          scheduledAt: eventScheduleJson(item),
          attributes: attributes.get(item.catalog_item_id) ?? [],
        }
      : null,
  }));
}

/** The dated sessions (weeks / milestones / generated days), shaped for the client. */
async function detailCheckpoints(
  client: PoolClient,
  challengeId: string,
  status: ChallengeStatus,
) {
  const result = await client.query<{
    id: string; title: string; description: string | null; position: number; kind: string;
    starts_at: Date | null; due_at: Date | null;
    item_count: number; total_runtime_minutes: number | null;
  }>(
    `SELECT cc.id, cc.title, cc.description, cc.position, cc.kind, cc.starts_at, cc.due_at,
            count(i.id)::int AS item_count,
            nullif(sum(ci.runtime_minutes), 0)::int AS total_runtime_minutes
       FROM challenge_checkpoints cc
       LEFT JOIN challenge_items i ON i.checkpoint_id = cc.id AND i.archived_at IS NULL
       LEFT JOIN catalog_items ci ON ci.id = i.catalog_item_id
      WHERE cc.challenge_id = $1 AND cc.archived_at IS NULL
      GROUP BY cc.id
      ORDER BY cc.position`,
    [challengeId],
  );
  const now = Date.now();
  return result.rows.map((checkpoint) => ({
    id: checkpoint.id, checkpointId: checkpoint.id, title: checkpoint.title,
    description: checkpoint.description, position: checkpoint.position,
    kind: checkpoint.kind as "day" | "week" | "session" | "milestone",
    opensAt: checkpoint.starts_at?.toISOString() ?? null,
    dueAt: checkpoint.due_at?.toISOString() ?? null,
    date: checkpoint.starts_at?.toISOString().slice(0, 10) ?? null,
    status: windowStatus(status, checkpoint.starts_at, checkpoint.due_at),
    itemCount: checkpoint.item_count,
    totalRuntimeMinutes: checkpoint.total_runtime_minutes,
    timeframe: checkpoint.starts_at && checkpoint.starts_at.getTime() > now
      ? "future" as const
      : checkpoint.due_at && checkpoint.due_at.getTime() <= now
      ? "past" as const
      : "current" as const,
  }));
}

export interface DetailChallengeRow {
  id: string;
  group_id: string;
  title: string;
  description: string | null;
  rules: string | null;
  rule_sections: unknown;
  start_date: string | null;
  end_date: string | null;
  status: ChallengeStatus;
  kind: "round" | "list";
  recipe_key: string | null;
  group_kind: string | null;
  results_anon: boolean;
  tracking_settings?: ProgressTracking;
  show_schedule?: boolean;
  results_all_comments?: boolean;
  published_as_template_at?: string | Date | null;
  time_zone?: string;
}

type ParticipantRow = { id: string; display_name: string; username: string; name_consent: boolean };

/**
 * Shapes a `ChallengeDetail` from an already-loaded challenge row. `getChallengeDetail`
 * feeds it the in-group view (real participants, live result); `getTemplatePreview`
 * feeds it the public view (no participants, the showcase computed for a visitor).
 */
/** A metric with nothing that names a person: no per-person series, no recommender beside an item. */
function publicMetric<T extends Record<string, unknown>>(metric: T): T {
  if (!Array.isArray(metric.series)) return metric;
  if (metric.groupBy === "participant") return { ...metric, series: [] };
  return {
    ...metric,
    series: (metric.series as Array<Record<string, unknown>>).map((row) => {
      const copy = { ...row };
      delete copy.recommendedBy;
      return copy;
    }),
  };
}

export async function buildChallengeDetail(
  client: PoolClient,
  ch: DetailChallengeRow,
  viewer: { userId: string | null; role: string | null; isParticipant: boolean },
  opts: { participants?: ParticipantRow[]; result?: unknown; reader?: PoolClient } = {},
) {
  const challengeId = ch.id;
  // The reads below don't depend on each other. With `opts.reader` (a pool, outside any transaction) they go out
  // together, one wave instead of a round trip each; inside a transaction they run one by one on its client.
  const reader = opts.reader ?? client;
  const all = opts.reader
    ? <T extends readonly unknown[]>(tasks: { [K in keyof T]: () => Promise<T[K]> }) => Promise.all(tasks.map((task) => task())) as unknown as Promise<T>
    : async <T extends readonly unknown[]>(tasks: { [K in keyof T]: () => Promise<T[K]> }) => {
        const out: unknown[] = [];
        for (const task of tasks) out.push(await task());
        return out as unknown as T;
      };
  const [fields, participants, allTypes, liveMetrics, checkpoints, libraryRows, roundItems, ratingFieldIds, itemScores] = await all([
    () => fieldsForChallenge(reader, challengeId),
    async () => opts.participants
      ?? (await reader.query<ParticipantRow>(
        `SELECT u.id, u.display_name, u.username, cp.name_consent
           FROM challenge_participants cp JOIN users u ON u.id = cp.user_id
          WHERE cp.challenge_id = $1 AND cp.removed_at IS NULL ORDER BY u.display_name`,
        [challengeId],
      )).rows,
    () => entryTypesForChallenge(reader, challengeId),
    () => viewer.userId === null ? publicMetricsForChallenge(reader, challengeId) : metricsForChallenge(reader, challengeId),
    // Checkpoints (dated sessions) are an always-available array, independent of
    // whether the round also has items. `items` stays overloaded for the
    // single-axis screens: a pure daily round still gets its checkpoints here.
    () => detailCheckpoints(reader, challengeId, ch.status),
    // The libraries the challenge draws items from — never shown on a public preview.
    async () => viewer.userId === null ? [] : readChallengeLibraries(reader, challengeId, ch.group_id, ch.recipe_key),
    () => detailItems(reader, challengeId, ch.status, viewer.userId === null),
    () => challengeRatingFieldIds(reader, challengeId),
    () => challengeItemScores(reader, challengeId, viewer.userId, ch.group_id),
  ] as const);
  const primaryType = primaryOf(allTypes);
  const challengeHasPeriod = ch.start_date !== null && ch.end_date !== null;
  const fieldsByType = new Map<string, typeof fields>();
  for (const field of fields) {
    const list = fieldsByType.get(field.entryTypeId as string) ?? [];
    list.push(field);
    fieldsByType.set(field.entryTypeId as string, list);
  }
  const completionType = completionOf(allTypes);
  const entryTypes = allTypes.map((type) => ({
    id: type.id,
    name: type.name,
    semanticKey: type.semantic_key,
    purpose: purposeOf(type),
    submissionMode: type.submission_mode,
    targetPolicy: targetPolicyOf(type),
    cardinality: cardinalityOf(type),
    schedulePolicy: schedulePolicyOf(type, challengeHasPeriod),
    isPrimary: type.is_primary || type.id === primaryType?.id,
    countsCompletion: type.id === completionType?.id,
    visibilityPolicy: type.visibility_policy,
    answerScope: type.answer_scope,
    sharedEditPolicy: type.shared_edit_policy,
    // Set on a type whose entries live inside an entry of another — a workout's exercise records.
    parentTypeId: type.parent_type_id,
    fields: fieldsByType.get(type.id) ?? [],
  }));
  const primaryEntryTypeId = primaryType?.id ?? null;
  const completionEntryTypeId = completionType?.id ?? null;
  // Rankings + affinity are computed live from the entries; `result_blocks` only
  // decides which of them show. The template preview passes its own `result`.
  const result = "result" in opts
    ? opts.result
    : await resultForChallenge(client, challengeId, liveMetrics, { liveRankings: true });
  // A visitor (no viewer) never gets the raw metrics: their per-person rows carry real names and ids, and item
  // rows say which member recommended what. The masked copy inside the public `result` when there is one,
  // otherwise only what names nobody.
  const metrics = viewer.userId !== null
    ? liveMetrics
    : (result as { metrics?: typeof liveMetrics } | null)?.metrics ?? liveMetrics.map(publicMetric);
  // The client's `submissionMode` answers "how does a participant pick what to
  // log". A round with catalog items is "item" even when its primary type
  // (a reading club's daily progress) is `daily`.
  const submissionMode = usesRoundItems(allTypes)
    ? "item"
    : primaryType?.submission_mode ?? "free";
  const primaryFields = primaryEntryTypeId
    ? fieldsByType.get(primaryEntryTypeId) ?? []
    : fields;
  const libraries = libraryRows.map(({ id, kind, source, label }) => ({ id, kind, source, label }));
  const items = submissionMode === "daily" && ch.start_date === null
    ? []
    : roundItems.length
    ? roundItems
    : checkpoints;
  return {
    id: ch.id,
    groupId: ch.group_id,
    title: ch.title,
    description: ch.description,
    rules: ch.rules,
    ruleSections: parseRuleSections(ch.rule_sections, ch.rules),
    startsOn: ch.start_date,
    endsOn: ch.end_date,
    timeZone: ch.time_zone ?? "UTC",
    status: ch.status,
    kind: ch.kind,
    recipeKey: ch.recipe_key ?? null,
    scope: ch.group_kind === "personal" ? "personal" : "group",
    resultsAnon: ch.results_anon,
    trackingSettings: ch.tracking_settings ?? {},
    showSchedule: ch.show_schedule ?? true,
    resultsAllComments: ch.results_all_comments === true,
    publishedAsTemplate: ch.published_as_template_at != null,
    submissionMode,
    completionEntryTypeId,
    // What "the rating" of an item is read from, when a metric is named the challenge's rating (see rating.ts).
    ratingFieldIds,
    itemScores,
    viewerRole: viewer.role,
    isParticipant: viewer.isParticipant,
    // The viewer's own name-in-publication consent for this challenge (V1 §12).
    viewerNameConsent: participants.find((row) => row.id === viewer.userId)?.name_consent ?? false,
    fields: primaryFields,
    libraries,
    entryTypes,
    items,
    checkpoints,
    participants: participants.map((participant) => ({
      id: participant.id, userId: participant.id, name: participant.display_name, username: participant.username,
      nameConsent: participant.name_consent,
    })),
    metrics,
    result,
  };
}

export async function getChallengeDetail(session: SessionContext, challengeId: string) {
  return withClient(async (client) => {
    const access = await challengeAccess(session.user.id, challengeId, client);
    const detail = await buildChallengeDetail(
      client,
      access.challenge as unknown as DetailChallengeRow,
      {
        userId: session.user.id,
        role: access.challenge.role,
        isParticipant: access.challenge.is_participant,
      },
      // A plain read, so its independent queries may go out together on the pool's other connections.
      { reader: getPool() as unknown as PoolClient },
    );
    // Added here, not in the shared builder: a public preview must never name the group.
    return { ...detail, groupName: access.challenge.group_kind === "personal" ? null : access.challenge.group_name };
  });
}

export async function updateChallenge(
  session: SessionContext,
  challengeId: string,
  body: Record<string, unknown>,
) {
  return inTransaction(async (client) => {
    const access = await challengeAccess(session.user.id, challengeId, client, true);
    if (!access.canManage) throw new ApiError(403, "forbidden", "Somente administradores podem editar o desafio.");
    if (access.challenge.status === "closed") {
      throw new ApiError(409, "challenge_locked", "Desafios encerrados preservam sua leitura histórica.");
    }
    const title = body.title === undefined ? access.challenge.title : stringValue(body, "title", { max: 160 })!;
    const description = body.description === undefined
      ? access.challenge.description
      : stringValue(body, "description", { max: 2_000, optional: true }) ?? null;
    const ruleSections = body.ruleSections === undefined && body.rules === undefined
      ? parseRuleSections(access.challenge.rule_sections, access.challenge.rules)
      : parseRuleSections(body.ruleSections, body.rules);
    const rules = rulesCompatibilityText(ruleSections);
    const rawStartDate = Object.hasOwn(body, "startsOn")
      ? body.startsOn
      : Object.hasOwn(body, "startDate")
        ? body.startDate
        : access.challenge.start_date;
    const rawEndDate = Object.hasOwn(body, "endsOn")
      ? body.endsOn
      : Object.hasOwn(body, "endDate")
        ? body.endDate
        : access.challenge.end_date;
    // A challenge already under way that only now gets an end: its start is the first day it has —
    // the day it was made, or its earliest entry if one is dated before that. Nobody is asked for it.
    const givenEnd = rawEndDate !== undefined && rawEndDate !== null && rawEndDate !== "";
    const givenStart = rawStartDate !== undefined && rawStartDate !== null && rawStartDate !== "";
    const firstDay = givenEnd && !givenStart
      ? (await oneOrNull<{ day: string }>(
          client,
          `SELECT least(
                    (c.created_at AT TIME ZONE coalesce(c.time_zone, 'UTC'))::date,
                    (SELECT min(e.occurred_on) FROM entries e WHERE e.challenge_id = c.id AND e.deleted_at IS NULL),
                    (SELECT min((e.submitted_at AT TIME ZONE coalesce(c.time_zone, 'UTC'))::date) FROM entries e WHERE e.challenge_id = c.id AND e.deleted_at IS NULL)
                  )::text AS day
             FROM challenges c WHERE c.id = $1`,
          [challengeId],
        ))?.day ?? null
      : null;
    const { startDate, endDate } = dateRange(firstDay ?? rawStartDate, rawEndDate);
    const scheduleChanged =
      startDate !== access.challenge.start_date || endDate !== access.challenge.end_date;
    const allTypes = await entryTypesForChallenge(client, challengeId);
    let trackingSettings = access.challenge.tracking_settings ?? {};
    if (body.trackingSettings !== undefined) {
      try { trackingSettings = parseProgressTracking(body.trackingSettings); }
      catch (error) { throw new ApiError(400, "invalid_tracking", (error as Error).message); }
      const performance = trackingSettings.performance;
      const ids = [...(performance?.fieldIds ?? []), ...(performance?.seriesFieldId ? [performance.seriesFieldId] : []),
        ...Object.entries(performance?.rules ?? {}).flatMap(([id, rule]) => [id, ...(rule.contextFieldId ? [rule.contextFieldId] : [])])];
      const trackingTypes = allTypes.filter((type) => type.answer_scope !== "shared" && type.purpose !== "rating" && type.purpose !== "expectation"
        && (type.parent_type_id || type.submission_mode === "daily" || type.purpose === "checkin" || type.purpose === "progress"));
      const fields = await fieldsForChallenge(client, challengeId);
      if (ids.some((id) => !fields.some((field) => field.id === id && field.type === "number" && trackingTypes.some((type) => type.id === field.entryTypeId)))) {
        throw new ApiError(400, "invalid_tracking_fields", "Choose numeric properties from a progress record.");
      }
      const sourceOf = (id: string) => fields.find((field) => field.id === id)?.entryTypeId;
      for (const [id, rule] of Object.entries(performance?.rules ?? {})) {
        if (rule.contextFieldId && sourceOf(id) !== sourceOf(rule.contextFieldId)) throw new ApiError(400, "invalid_tracking_fields", "Comparison properties must belong to the same record.");
      }
      if (performance?.mode === "product" && new Set(performance.fieldIds.map(sourceOf)).size > 1) throw new ApiError(400, "invalid_tracking_fields", "Formula properties must belong to the same record.");
      if (performance?.seriesFieldId) {
        const selected = performance.fieldIds.length ? performance.fieldIds : fields.filter((field) => field.type === "number" && trackingTypes.some((type) => type.id === field.entryTypeId)).flatMap((field) => typeof field.id === "string" ? [field.id] : []);
        if (selected.some((id) => sourceOf(id) !== sourceOf(performance.seriesFieldId!))) throw new ApiError(400, "invalid_tracking_fields", "Set or attempt numbers must belong to the same record as the tracked properties.");
      }
    }
    // Checkpoints are generated only for recipes that bind entries to them, not
    // for every "daily" primary type (a reading club's progress is `while_active`).
    const checkpointDriven = allTypes.some((type) => schedulePolicyOf(type, true) === "checkpoint");

    if (access.challenge.status === "active" && scheduleChanged) {
      // A agenda de um desafio ativo pode ser estendida ou remarcada à vontade,
      // mas nunca de um jeito que deixe um registro já enviado fora do período.
      if (startDate !== null && endDate !== null) {
        const stranded = await oneOrNull<{ count: number }>(
          client,
          `SELECT count(*)::int AS count FROM entries
            WHERE challenge_id=$1 AND deleted_at IS NULL
              AND (occurred_on < $2::date OR occurred_on > $3::date)`,
          [challengeId, startDate, endDate],
        );
        if (stranded && stranded.count > 0) {
          throw new ApiError(
            409,
            "schedule_would_strand_entries",
            `Este período deixaria ${stranded.count} registro(s) fora do desafio. Ajuste ou remova esses registros antes de encurtar as datas.`,
          );
        }
      } else if (checkpointDriven) {
        const anyEntry = await oneOrNull<{ count: number }>(
          client,
          "SELECT count(*)::int AS count FROM entries WHERE challenge_id=$1 AND deleted_at IS NULL",
          [challengeId],
        );
        if (anyEntry && anyEntry.count > 0) {
          throw new ApiError(
            409,
            "schedule_would_strand_entries",
            `Este desafio diário já tem ${anyEntry.count} registro(s) presos ao calendário. Defina um período em vez de retirá-lo.`,
          );
        }
      }
    }

    await client.query(
      `UPDATE challenges SET title=$2, description=$3, rules=$4, rule_sections=$5::jsonb,
              start_date=$6, end_date=$7, tracking_settings=$8::jsonb, updated_at=now() WHERE id=$1`,
      [challengeId, title, description, rules, JSON.stringify(ruleSections), startDate, endDate, JSON.stringify(trackingSettings)],
    );
    if (
      checkpointDriven
      && (access.challenge.status === "draft"
        || (access.challenge.status === "active" && scheduleChanged))
    ) {
      if (startDate !== null && endDate !== null) {
        await generateDailyCheckpoints(client, challengeId, startDate, endDate);
      } else {
        // No dates, no days: the day checkpoints are deleted (responses keep their own date).
        const days = await client.query<{ id: string }>("SELECT id FROM challenge_checkpoints WHERE challenge_id = $1", [challengeId]);
        await deleteCheckpointsHard(client, days.rows.map((row) => row.id));
      }
    }
    // New dates are a different challenge to look at from outside: a published link is replaced, so an old
    // one never shows a period nobody shared. The person copies the new link (the client says so).
    let linkRotated = false;
    if (scheduleChanged && access.challenge.results_published_at !== null) {
      const shareToken = generateOpaqueToken();
      await client.query(
        "UPDATE challenges SET result_share_token_hash = $2, result_share_token = $3, updated_at = now() WHERE id = $1",
        [challengeId, await hashToken(shareToken), shareToken],
      );
      linkRotated = true;
    }
    await writeAudit(client, access.challenge.group_id, challengeId, session.user.id,
      "challenge.updated", "challenge", challengeId,
      { title: access.challenge.title, description: access.challenge.description,
        ruleSections: parseRuleSections(access.challenge.rule_sections, access.challenge.rules),
        trackingSettings: access.challenge.tracking_settings ?? {},
        startsOn: access.challenge.start_date, endsOn: access.challenge.end_date },
      { title, description, ruleSections, trackingSettings, startsOn: startDate, endsOn: endDate });
    return {
      id: challengeId, title, description, rules, ruleSections, trackingSettings, startsOn: startDate, endsOn: endDate,
      linkRotated,
    };
  });
}
