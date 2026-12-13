import type { PoolClient } from "pg";

import type { SessionContext } from "../../auth";
import { inTransaction, oneOrNull } from "../../db";
// Direct module imports, not the `goa-domain` barrel: that barrel also re-exports
// `createChallenge`, which imports this file — going through it would form a cycle.
import { challengeAccess } from "../domain/access";
import { writeAudit } from "../domain/audit";
import { publicId, semanticKey } from "../domain/shared";
import { insertField } from "../domain/fields";
import { ApiError } from "../../http";
import { isItemGoalTrackingType } from "../../item-goal-tracking";
import { PAGE_COUNT_KEY, pageCountType } from "./recipes";
import { deleteEntryTypesHard } from "../hard-delete";

export type SubmissionMode = "item" | "daily" | "free";
export type Purpose = "progress" | "completion" | "expectation" | "rating" | "checkin";
export type TargetPolicy = "required" | "optional" | "none";
export type Cardinality =
  | "once_per_item"
  | "once_per_item_day"
  | "repeatable"
  | "once_per_day";
export type SchedulePolicy = "free" | "while_active" | "checkpoint";
export type VisibilityPolicy = "group_realtime" | "after_own" | "after_close" | "author_only" | "until_reveal";
export type AnswerScope = "individual" | "shared";
export type SharedEditPolicy = "members_fill_admin_corrects" | "members_can_edit";

export const VISIBILITY_POLICIES: readonly VisibilityPolicy[] = [
  "group_realtime", "after_own", "after_close", "author_only", "until_reveal",
];

function isVisibilityPolicy(value: unknown): value is VisibilityPolicy {
  return typeof value === "string" && (VISIBILITY_POLICIES as readonly string[]).includes(value);
}

export interface EntryTypeRow {
  id: string;
  challenge_id: string;
  semantic_key: string;
  name: string;
  submission_mode: SubmissionMode;
  purpose: Purpose | null;
  target_policy: TargetPolicy | null;
  cardinality: Cardinality | null;
  schedule_policy: SchedulePolicy | null;
  is_primary: boolean;
  visibility_policy: VisibilityPolicy;
  answer_scope: AnswerScope;
  shared_edit_policy: SharedEditPolicy | null;
  /** Set on a type whose entries live inside an entry of another type (a workout's exercise records). */
  parent_type_id: string | null;
}

const SELECT_COLUMNS = `id, challenge_id, semantic_key, name, submission_mode,
  purpose, target_policy, cardinality, schedule_policy, is_primary, visibility_policy,
  answer_scope, shared_edit_policy, parent_type_id`;

/**
 * The four orthogonal axes are nullable until every legacy row is backfilled, so
 * every reader goes through these fallbacks. They mirror migration 0012's
 * backfill: `submission_mode` is the source of truth when an axis is still null.
 */
export function targetPolicyOf(type: Pick<EntryTypeRow, "submission_mode" | "target_policy">): TargetPolicy {
  if (type.target_policy) return type.target_policy;
  return type.submission_mode === "item" ? "required" : "none";
}

export function cardinalityOf(type: Pick<EntryTypeRow, "submission_mode" | "cardinality">): Cardinality {
  if (type.cardinality) return type.cardinality;
  if (type.submission_mode === "item") return "once_per_item";
  if (type.submission_mode === "daily") return "once_per_day";
  return "repeatable";
}

export function schedulePolicyOf(
  type: Pick<EntryTypeRow, "submission_mode" | "schedule_policy">,
  challengeHasPeriod: boolean,
): SchedulePolicy {
  if (type.schedule_policy) return type.schedule_policy;
  if (type.submission_mode === "item") return "while_active";
  if (type.submission_mode === "daily") return challengeHasPeriod ? "checkpoint" : "free";
  return "free";
}

export function purposeOf(type: Pick<EntryTypeRow, "submission_mode" | "purpose">): Purpose {
  return type.purpose ?? (type.submission_mode === "item" ? "rating" : "checkin");
}

/**
 * The type the single-type surfaces (challenge detail's flat `fields`, the
 * metrics tab, activation readiness) default to. When a challenge carries an
 * "expectativa" type alongside the real one, that extra type never wins.
 * `types` in `entryTypesForChallenge` order (oldest first), so the oldest wins a tie.
 */
export function primaryOf(types: EntryTypeRow[]): EntryTypeRow | null {
  const rank = (type: EntryTypeRow) => (type.is_primary ? 0 : 2) + (type.purpose === "expectation" ? 1 : 0);
  return [...types].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

export async function primaryEntryType(
  client: PoolClient,
  challengeId: string,
): Promise<EntryTypeRow | null> {
  return primaryOf(await entryTypesForChallenge(client, challengeId));
}

/**
 * The type whose entries mean "done" for progress counters and completion rate:
 * a dedicated `completion` type wins, otherwise the primary type is the signal
 * (a rating = "assisti e avaliei", a check-in = "fiz hoje" — an expectation or a
 * mid-round progress note never counts).
 */
export function completionOf(types: EntryTypeRow[]): EntryTypeRow | null {
  return (
    types.find((type) => type.purpose === "completion")
    // A visit that holds records (a workout) is the "done" signal — not one of the records inside it.
    ?? types.find((type) => types.some((child) => child.parent_type_id === type.id))
    ?? types.find((type) => type.is_primary)
    ?? types.find((type) => type.purpose !== "expectation")
    ?? types[0]
    ?? null
  );
}

export async function completionEntryType(
  client: PoolClient,
  challengeId: string,
): Promise<EntryTypeRow | null> {
  return completionOf(await entryTypesForChallenge(client, challengeId));
}

export async function entryTypesForChallenge(
  client: PoolClient,
  challengeId: string,
): Promise<EntryTypeRow[]> {
  const result = await client.query<EntryTypeRow>(
    `SELECT ${SELECT_COLUMNS} FROM entry_types
      WHERE challenge_id = $1 AND archived_at IS NULL
      ORDER BY created_at, is_primary DESC, id`,
    [challengeId],
  );
  return result.rows;
}

/**
 * The pair behind "one check-in holds several item records" — a workout and its exercise performances.
 * `null` for every ordinary challenge. There is at most one pair per challenge.
 */
export function sessionPairOf(types: EntryTypeRow[]): { parent: EntryTypeRow; child: EntryTypeRow } | null {
  const child = types.find((type) => type.parent_type_id !== null);
  const parent = child ? types.find((type) => type.id === child.parent_type_id) : null;
  return child && parent ? { parent, child } : null;
}

/** The type nested inside `parentTypeId` — a workout's exercise records — or `null` for an ordinary type. */
export async function childEntryType(
  client: PoolClient,
  challengeId: string,
  parentTypeId: string,
): Promise<EntryTypeRow | null> {
  return oneOrNull<EntryTypeRow>(
    client,
    `SELECT ${SELECT_COLUMNS} FROM entry_types
      WHERE challenge_id = $1 AND parent_type_id = $2 AND archived_at IS NULL`,
    [challengeId, parentTypeId],
  );
}

export async function entryTypeById(
  client: PoolClient,
  challengeId: string,
  entryTypeId: string,
): Promise<EntryTypeRow | null> {
  return oneOrNull<EntryTypeRow>(
    client,
    `SELECT ${SELECT_COLUMNS} FROM entry_types
      WHERE id = $1 AND challenge_id = $2 AND archived_at IS NULL`,
    [entryTypeId, challengeId],
  );
}

/**
 * Owner/admin changes how one entry type behaves once it exists: who sees other
 * participants' answers (`visibilityPolicy`) and, for a shared answer, who may
 * fill or correct it (`sharedEditPolicy`). Either or both in one call. Safe and
 * non-destructive — allowed while the round is active — but blocked once it is
 * closed and frozen.
 */
export async function updateEntryTypeVisibility(
  session: SessionContext,
  challengeId: string,
  entryTypeId: string,
  body: Record<string, unknown>,
) {
  const wantsVisibility = body.visibilityPolicy !== undefined;
  const wantsEditPolicy = body.sharedEditPolicy !== undefined;
  // A type's name is just what it's called on screen ("Treino", "Sessão") — renaming it touches no answer.
  const wantsName = body.name !== undefined;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (wantsName && (!name || Array.from(name).length > 60)) {
    throw new ApiError(400, "invalid_entry_type_name", "Dê um nome de até 60 caracteres.");
  }
  if (!wantsVisibility && !wantsEditPolicy && !wantsName) {
    throw new ApiError(400, "invalid_visibility", "Política de visibilidade inválida.");
  }
  if (wantsVisibility && !isVisibilityPolicy(body.visibilityPolicy)) {
    throw new ApiError(400, "invalid_visibility", "Política de visibilidade inválida.");
  }
  if (wantsEditPolicy && body.sharedEditPolicy !== "members_fill_admin_corrects" && body.sharedEditPolicy !== "members_can_edit") {
    throw new ApiError(400, "invalid_shared_edit_policy", "Escolha quem pode preencher ou corrigir a resposta compartilhada.");
  }
  return inTransaction(async (client) => {
    const access = await challengeAccess(session.user.id, challengeId, client, true);
    if (!access.canManage) throw new ApiError(403, "forbidden", "Somente administradores mudam os tipos de registro.");
    if (access.challenge.status === "closed") {
      throw new ApiError(409, "challenge_closed", "Um desafio encerrado fica congelado.");
    }
    const type = await oneOrNull<{
      visibility_policy: string; name: string; answer_scope: AnswerScope; shared_edit_policy: SharedEditPolicy | null;
    }>(
      client,
      `SELECT visibility_policy, name, answer_scope, shared_edit_policy
         FROM entry_types WHERE id = $1 AND challenge_id = $2 AND archived_at IS NULL FOR UPDATE`,
      [entryTypeId, challengeId],
    );
    if (!type) throw new ApiError(404, "not_found", "Tipo de registro não encontrado.");
    if (wantsEditPolicy && type.answer_scope !== "shared") {
      throw new ApiError(409, "not_shared", "Só respostas compartilhadas têm essa regra.");
    }
    const visibilityPolicy = wantsVisibility ? (body.visibilityPolicy as VisibilityPolicy) : (type.visibility_policy as VisibilityPolicy);
    const sharedEditPolicy = wantsEditPolicy ? (body.sharedEditPolicy as SharedEditPolicy) : type.shared_edit_policy;
    if (wantsName && name !== type.name) {
      await client.query(
        "UPDATE entry_types SET name = $3, updated_at = now() WHERE id = $1 AND challenge_id = $2",
        [entryTypeId, challengeId, name],
      );
      await writeAudit(
        client, access.challenge.group_id, challengeId, session.user.id,
        "entry_type.renamed", "entry_type", entryTypeId, { name: type.name }, { name },
      );
    }
    if (visibilityPolicy !== type.visibility_policy) {
      await client.query(
        "UPDATE entry_types SET visibility_policy = $3, updated_at = now() WHERE id = $1 AND challenge_id = $2",
        [entryTypeId, challengeId, visibilityPolicy],
      );
      await writeAudit(
        client, access.challenge.group_id, challengeId, session.user.id,
        "entry_type.visibility_changed", "entry_type", entryTypeId,
        { visibilityPolicy: type.visibility_policy }, { visibilityPolicy },
      );
    }
    if (sharedEditPolicy !== type.shared_edit_policy) {
      await client.query(
        "UPDATE entry_types SET shared_edit_policy = $3, updated_at = now() WHERE id = $1 AND challenge_id = $2",
        [entryTypeId, challengeId, sharedEditPolicy],
      );
      await writeAudit(
        client, access.challenge.group_id, challengeId, session.user.id,
        "entry_type.shared_edit_policy_changed", "entry_type", entryTypeId,
        { sharedEditPolicy: type.shared_edit_policy }, { sharedEditPolicy },
      );
    }
    return { id: entryTypeId, visibilityPolicy, ...(type.answer_scope === "shared" ? { sharedEditPolicy } : {}) };
  });
}

/** Any of the challenge's types point at a round item (film / book). */
export function usesRoundItems(types: EntryTypeRow[]): boolean {
  return types.some((type) => targetPolicyOf(type) !== "none");
}

const EXPECTATION_SEMANTIC_KEY = "expectativa";

/**
 * The optional Cinema/Estante "Expectativa" type (V1 §3.1): a pre-watch 0–5
 * rating, one per item, editable independently of the actual rating. Its default visibility is
 * "after_own" so nobody's number is coloured by seeing everyone else's guess
 * before they commit their own.
 */
export async function seedExpectationType(
  client: PoolClient,
  challengeId: string,
): Promise<string> {
  const typeId = publicId();
  await client.query(
    `INSERT INTO entry_types
       (id, challenge_id, semantic_key, name, submission_mode, purpose, target_policy,
        cardinality, schedule_policy, is_primary, visibility_policy, created_at, updated_at)
     VALUES ($1,$2,$3,'Expectativa','item','expectation','required','once_per_item','while_active',false,'after_own',now(),now())`,
    [typeId, challengeId, EXPECTATION_SEMANTIC_KEY],
  );
  await insertField(
    client,
    challengeId,
    typeId,
    { key: EXPECTATION_SEMANTIC_KEY, label: "Expectativa", type: "rating", required: true, config: { min: 0, max: 5, step: 0.5 } },
    0,
  );
  return typeId;
}

/**
 * Owner/admin turns the optional expectation type on or off. Structural, so
 * draft-only; turning it off is refused once it has entries. A recipe with no
 * rating type over round items (Hábito, a reading club's progress) cannot host
 * an expectation at all.
 */
export async function setExpectationEnabled(
  session: SessionContext,
  challengeId: string,
  body: Record<string, unknown>,
) {
  if (typeof body.enabled !== "boolean") {
    throw new ApiError(400, "invalid_request", "Informe se a expectativa fica ligada ou desligada.");
  }
  return inTransaction(async (client) => {
    const access = await challengeAccess(session.user.id, challengeId, client, true);
    if (!access.canManage) throw new ApiError(403, "forbidden", "Somente administradores mudam os tipos de registro.");
    if (access.challenge.status !== "draft") {
      throw new ApiError(409, "challenge_locked", "A expectativa só entra ou sai enquanto o desafio é um rascunho.");
    }
    const types = await entryTypesForChallenge(client, challengeId);
    const hasRatingOverItems =
      usesRoundItems(types) && types.some((type) => purposeOf(type) === "rating");
    if (!hasRatingOverItems) {
      throw new ApiError(409, "expectation_unsupported", "A expectativa só existe num modelo de avaliação de filmes ou livros.");
    }

    const active = types.find((type) => purposeOf(type) === "expectation");
    if (body.enabled) {
      if (active) return { enabled: true, entryTypeId: active.id };
      const entryTypeId = await seedExpectationType(client, challengeId);
      await writeAudit(client, access.challenge.group_id, challengeId, session.user.id,
        "entry_type.created", "entry_type", entryTypeId, null, { purpose: "expectation" });
      return { enabled: true, entryTypeId };
    }

    if (!active) return { enabled: false, entryTypeId: null };
    const withEntries = await oneOrNull<{ count: number }>(
      client,
      "SELECT count(*)::int AS count FROM entries WHERE entry_type_id=$1 AND deleted_at IS NULL",
      [active.id],
    );
    if (withEntries && withEntries.count > 0) {
      throw new ApiError(409, "expectation_has_entries", "Já há expectativas registradas, não dá para remover o tipo.");
    }
    await deleteEntryTypesHard(client, [active.id]);
    await writeAudit(client, access.challenge.group_id, challengeId, session.user.id,
      "entry_type.deleted", "entry_type", active.id, null, { purpose: "expectation" });
    return { enabled: false, entryTypeId: null };
  });
}

/**
 * Adds a new shared-scope response: one field with a single value for the
 * whole item, not one per participant ("Final score: shared", say, kept
 * separate from an individual "Comment" type). Additive and non-destructive,
 * so it's allowed any time the
 * challenge isn't closed, same as other structural additions.
 */
export async function addSharedResponseType(
  session: SessionContext,
  challengeId: string,
  body: Record<string, unknown>,
) {
  if (body.sharedEditPolicy !== undefined && body.sharedEditPolicy !== "members_fill_admin_corrects" && body.sharedEditPolicy !== "members_can_edit") {
    throw new ApiError(400, "invalid_shared_edit_policy", "Escolha quem pode preencher ou corrigir a resposta compartilhada.");
  }
  const editPolicy = "members_fill_admin_corrects";
  return inTransaction(async (client) => {
    const access = await challengeAccess(session.user.id, challengeId, client, true);
    if (!access.canManage) throw new ApiError(403, "forbidden", "Somente administradores adicionam tipos de registro.");
    if (access.challenge.status === "closed") {
      throw new ApiError(409, "challenge_locked", "Um desafio encerrado fica congelado.");
    }
    const types = await entryTypesForChallenge(client, challengeId);
    if (!usesRoundItems(types) || types.some((type) => type.parent_type_id)) {
      throw new ApiError(409, "shared_unsupported", "Uma resposta compartilhada precisa de um desafio com itens.");
    }
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : "Resposta compartilhada";
    // `(challenge_id, semantic_key)` is unique across archived types too, so a
    // name reused after a removal must still get a fresh key.
    const used = new Set(
      (await client.query<{ semantic_key: string }>(
        "SELECT semantic_key FROM entry_types WHERE challenge_id = $1", [challengeId],
      )).rows.map((row) => row.semantic_key),
    );
    const base = semanticKey(body.key ?? name, "compartilhado");
    let key = base;
    for (let suffix = 2; used.has(key); suffix += 1) key = `${base}_${suffix}`.slice(0, 64);

    const typeId = publicId();
    await client.query(
      `INSERT INTO entry_types
         (id, challenge_id, semantic_key, name, submission_mode, purpose, target_policy,
          cardinality, schedule_policy, is_primary, visibility_policy, answer_scope, shared_edit_policy,
          created_at, updated_at)
       VALUES ($1,$2,$3,$4,'item','rating','required','once_per_item','while_active',false,'group_realtime','shared',$5,now(),now())`,
      [typeId, challengeId, key, name, editPolicy],
    );
    const field = await insertField(
      client, challengeId, typeId,
      (body.field && typeof body.field === "object" ? body.field : { key: "valor", label: name, type: "number" }) as Record<string, unknown>,
      0,
    );
    await writeAudit(client, access.challenge.group_id, challengeId, session.user.id,
      "entry_type.created", "entry_type", typeId, null, { name, answerScope: "shared", sharedEditPolicy: editPolicy });
    return { id: typeId, name, sharedEditPolicy: editPolicy, fieldId: field.id };
  });
}

/**
 * Removes a response type from a challenge — how a challenge ends up with only
 * shared answers (or only individual ones) even though a recipe always seeds an
 * individual one. Never leaves a challenge with no response type at all. A type
 * that already has answers is refused with their count (and the metrics that read it)
 * until the caller confirms with `deleteAnswers`, which deletes those answers with it;
 * metrics that read its fields are listed in the refusal and removed once the caller
 * confirms too (`archiveMetrics`). A completion-rate metric moves to the type that
 * takes over instead.
 */
export async function archiveEntryType(
  session: SessionContext,
  challengeId: string,
  entryTypeId: string,
  options: { archiveMetrics?: boolean; deleteAnswers?: boolean } = {},
) {
  return inTransaction(async (client) => {
    const access = await challengeAccess(session.user.id, challengeId, client, true);
    if (!access.canManage) throw new ApiError(403, "forbidden", "Somente administradores removem tipos de registro.");
    if (access.challenge.status === "closed") {
      throw new ApiError(409, "challenge_locked", "Um desafio encerrado fica congelado.");
    }
    const types = await entryTypesForChallenge(client, challengeId);
    const type = types.find((candidate) => candidate.id === entryTypeId);
    if (!type) throw new ApiError(404, "not_found", "Tipo de registro não encontrado.");
    const pair = sessionPairOf(types);
    if (pair && (pair.parent.id === entryTypeId || pair.child.id === entryTypeId)) {
      throw new ApiError(409, "session_type_locked", "Este desafio é de check-in com itens; crie outro para mudar.");
    }
    const remaining = types.filter((candidate) => candidate.id !== entryTypeId);
    if (!remaining.some((candidate) => purposeOf(candidate) !== "expectation")) {
      throw new ApiError(409, "last_entry_type", "O desafio precisa de pelo menos um tipo de registro.");
    }
    const withEntries = await oneOrNull<{ count: number }>(
      client,
      "SELECT count(*)::int AS count FROM entries WHERE entry_type_id=$1 AND deleted_at IS NULL",
      [entryTypeId],
    );
    const answerCount = withEntries?.count ?? 0;
    // Metrics are derived views (no answers live in them), so they can go with the
    // type — but only after the caller has seen which.
    const readByMetric = await client.query<{ id: string; label: string }>(
      `SELECT id, label FROM challenge_metrics
        WHERE challenge_id=$1 AND entry_type_id=$2 AND archived_at IS NULL AND operation <> 'completion_rate'
        ORDER BY position`,
      [challengeId, entryTypeId],
    );
    if (answerCount > 0 && !options.deleteAnswers) {
      throw new ApiError(
        409, "entry_type_has_entries",
        "Já há respostas nesse tipo de registro. Confirme para apagá-las junto.",
        { count: answerCount, metrics: readByMetric.rows.map((row) => row.label) },
      );
    }
    if (readByMetric.rows.length && !options.archiveMetrics) {
      throw new ApiError(
        409, "entry_type_has_metrics",
        "Métricas leem os campos desse tipo. Confirme para removê-las junto.",
        { metrics: readByMetric.rows.map((row) => row.label) },
      );
    }
    // Hand the primary role and any completion-rate metric to whichever type stays.
    await client.query("UPDATE entry_types SET is_primary=false WHERE id=$1", [entryTypeId]);
    const successor = remaining.find((candidate) => purposeOf(candidate) !== "expectation") ?? remaining[0];
    if (type.is_primary || !remaining.some((candidate) => candidate.is_primary)) {
      await client.query("UPDATE entry_types SET is_primary=true, updated_at=now() WHERE id=$1", [successor.id]);
    }
    await client.query(
      `UPDATE challenge_metrics SET entry_type_id=$3, updated_at=now()
        WHERE challenge_id=$1 AND entry_type_id=$2 AND operation='completion_rate' AND archived_at IS NULL`,
      [challengeId, entryTypeId, successor.id],
    );
    // The type leaves the database with its answers, fields and the metrics that read them.
    await deleteEntryTypesHard(client, [entryTypeId]);
    await writeAudit(client, access.challenge.group_id, challengeId, session.user.id,
      "entry_type.deleted", "entry_type", entryTypeId, null, { name: type.name, answerScope: type.answer_scope, answersDeleted: answerCount });
    return { id: entryTypeId, archived: true as const, answersDeleted: answerCount };
  });
}

/** Any type is bound to dated checkpoints — only meaningful with a fixed period. */
export function usesCheckpoints(types: EntryTypeRow[], challengeHasPeriod: boolean): boolean {
  return (
    challengeHasPeriod
    && types.some((type) => schedulePolicyOf(type, challengeHasPeriod) === "checkpoint")
  );
}

/** The catalog kind a recipe tracks; null when it has no round items. */
export function recipeCatalogKind(recipeKey: string | null): "film" | "book" | null {
  if (recipeKey === "cinema" || recipeKey === "cine_free" || recipeKey === "cine_curated") return "film";
  if (recipeKey === "library" || recipeKey === "bookshelf" || recipeKey === "reading_club" || recipeKey === "reading_daily") return "book";
  return null;
}

/** Whether a challenge's active types already count something toward a book's page count. */
async function countsPages(client: PoolClient, challengeId: string, exceptTypeId?: string): Promise<boolean> {
  const row = await oneOrNull<{ found: boolean }>(
    client,
    `SELECT EXISTS (
       SELECT 1 FROM challenge_fields f JOIN entry_types t ON t.id = f.entry_type_id
        WHERE f.challenge_id = $1 AND f.archived_at IS NULL AND t.archived_at IS NULL
          AND f.settings->'count'->'goal'->>'from' = 'page_count' AND ($2::text IS NULL OR t.id <> $2)
     ) AS found`,
    [challengeId, exceptTypeId ?? null],
  );
  return row?.found === true;
}

/** Native pages are eligible only while the linked book library exposes that property. */
async function visiblePageCount(client: PoolClient, groupId: string, kind: string): Promise<boolean> {
  if (kind !== "book") return false;
  const result = await oneOrNull<{ visible: boolean }>(client,
    `SELECT EXISTS (
       SELECT 1 FROM catalog_libraries l
       LEFT JOIN catalog_native_property_configs p ON p.library_id = l.id AND p.property_key = 'page_count'
       WHERE l.group_id = $1 AND l.kind = 'book' AND l.archived_at IS NULL AND NOT coalesce(p.hidden, false)
     ) AS visible`, [groupId]);
  return result?.visible === true;
}

/**
 * Per-challenge progress tracking. The selected numeric library property is
 * the endpoint for every item (pages, kilometres, lessons, etc.). Switching
 * that property or turning tracking off deletes the positions saved against
 * the previous endpoint, so they can never be silently reinterpreted.
 */
export async function setPageCountEnabled(
  session: SessionContext,
  challengeId: string,
  body: Record<string, unknown>,
) {
  // The original endpoint accepted a boolean for the book-only shortcut. Manage now sends the selected numeric
  // property's stable key instead; booleans stay supported for old clients and integration compatibility.
  const propertyKey = typeof body.enabled === "string" ? body.enabled.trim() : null;
  if (propertyKey !== null && !/^[a-z][a-z0-9_]{0,63}$/.test(propertyKey)) {
    throw new ApiError(400, "invalid_request", "Escolha uma propriedade numérica válida.");
  }
  if (propertyKey === null && typeof body.enabled !== "boolean") {
    throw new ApiError(400, "invalid_request", "Escolha uma propriedade para acompanhar.");
  }
  return inTransaction(async (client) => {
    const access = await challengeAccess(session.user.id, challengeId, client, true);
    if (!access.canManage) throw new ApiError(403, "forbidden", "Somente administradores mudam os tipos de registro.");
    if (access.challenge.status === "closed") {
      throw new ApiError(409, "challenge_locked", "Reabra o desafio para mudar o acompanhamento de progresso.");
    }
    const types = await entryTypesForChallenge(client, challengeId);
    const active = types.find((type) => isItemGoalTrackingType({
      semanticKey: type.semantic_key, purpose: purposeOf(type),
      parentTypeId: type.parent_type_id, isPrimary: type.is_primary,
    }));
    if (body.enabled !== false && types.some((type) => type.parent_type_id)) {
      throw new ApiError(409, "tracking_unsupported", "Os campos por exercício são separados de uma meta de conclusão.");
    }

    if (propertyKey !== null) {
      if (!usesRoundItems(types)) {
        throw new ApiError(409, "tracking_unsupported", "Este desafio não acompanha itens de uma biblioteca.");
      }
      const library = await oneOrNull<{ group_id: string; kind: string }>(
        client,
        "SELECT group_id, kind FROM challenge_libraries WHERE challenge_id = $1 LIMIT 1",
        [challengeId],
      );
      if (!library) throw new ApiError(409, "tracking_unsupported", "Escolha uma biblioteca para acompanhar progresso.");
      const nativeNumber = propertyKey === "page_count" && await visiblePageCount(client, library.group_id, library.kind);
      const customNumber = nativeNumber ? null : await oneOrNull<{ label: string }>(
        client,
        `SELECT label FROM catalog_attribute_defs
          WHERE group_id = $1 AND kind = $2 AND semantic_key = $3 AND type = 'number'
            AND hidden = false AND archived_at IS NULL`,
        [library.group_id, library.kind, propertyKey],
      );
      if (!nativeNumber && !customNumber) {
        throw new ApiError(409, "tracking_property_invalid", "A propriedade precisa ser um número visível desta biblioteca.");
      }

      const count = { goal: { from: propertyKey }, entry: "position", showDates: false };
      if (active) {
        const field = await oneOrNull<{ id: string; settings: Record<string, unknown> | null }>(
          client,
          `SELECT id, settings FROM challenge_fields
            WHERE challenge_id = $1 AND entry_type_id = $2 AND kind = 'number' AND archived_at IS NULL
            ORDER BY position LIMIT 1`,
          [challengeId, active.id],
        );
        if (!field) throw new ApiError(409, "tracking_field_missing", "O registro de progresso não tem um campo numérico.");
        const previous = field.settings && typeof field.settings === "object" ? field.settings : {};
        const previousCount = previous.count && typeof previous.count === "object" ? previous.count as Record<string, unknown> : {};
        const previousGoal = previousCount.goal && typeof previousCount.goal === "object" ? previousCount.goal as Record<string, unknown> : {};
        const changedProperty = previousGoal.from !== propertyKey;
        // Saved positions belong to the old endpoint and cannot be reinterpreted safely against a different one.
        if (changedProperty) await client.query("DELETE FROM entries WHERE entry_type_id = $1", [active.id]);
        const nextSettings = { ...previous, count: { ...count, ...previousCount, goal: count.goal } };
        await client.query(
          "UPDATE challenge_fields SET settings = $2::jsonb, updated_at = now() WHERE id = $1",
          [field.id, JSON.stringify(nextSettings)],
        );
        await writeAudit(client, access.challenge.group_id, challengeId, session.user.id,
          "entry_type.updated", "entry_type", active.id, null, { purpose: "progress", propertyKey, entriesDeleted: changedProperty });
        return { enabled: true, entryTypeId: active.id, propertyKey };
      }

      const entryTypeId = publicId();
      await client.query(
        `INSERT INTO entry_types
           (id, challenge_id, semantic_key, name, submission_mode, purpose, target_policy,
            cardinality, schedule_policy, is_primary, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,now(),now())`,
        [entryTypeId, challengeId, PAGE_COUNT_KEY, "Progress", pageCountType.submissionMode, pageCountType.purpose,
          pageCountType.targetPolicy, pageCountType.cardinality, pageCountType.schedulePolicy],
      );
      await insertField(client, challengeId, entryTypeId, {
        ...pageCountType.fields[0],
        label: "Progress",
        config: { min: 0, step: 1, count },
      }, 0);
      await writeAudit(client, access.challenge.group_id, challengeId, session.user.id,
        "entry_type.created", "entry_type", entryTypeId, null, { purpose: "progress", propertyKey });
      return { enabled: true, entryTypeId, propertyKey };
    }

    if (body.enabled) {
      if (recipeCatalogKind(access.challenge.recipe_key) !== "book" || !usesRoundItems(types)) {
        throw new ApiError(409, "page_count_unsupported", "A contagem de páginas existe nos desafios de livros.");
      }
      const library = await oneOrNull<{ group_id: string; kind: string }>(client,
        "SELECT group_id, kind FROM challenge_libraries WHERE challenge_id = $1 LIMIT 1", [challengeId]);
      if (!library || !await visiblePageCount(client, library.group_id, library.kind)) {
        throw new ApiError(409, "tracking_property_invalid", "A propriedade precisa ser um número visível desta biblioteca.");
      }
      if (active) return { enabled: true, entryTypeId: active.id };
      if (await countsPages(client, challengeId)) {
        throw new ApiError(409, "page_count_exists", "Este desafio já conta páginas.");
      }
      const entryTypeId = publicId();
      await client.query(
        `INSERT INTO entry_types
           (id, challenge_id, semantic_key, name, submission_mode, purpose, target_policy,
            cardinality, schedule_policy, is_primary, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,now(),now())`,
        [entryTypeId, challengeId, PAGE_COUNT_KEY, pageCountType.name, pageCountType.submissionMode, pageCountType.purpose,
          pageCountType.targetPolicy, pageCountType.cardinality, pageCountType.schedulePolicy],
      );
      for (const [index, field] of pageCountType.fields.entries()) await insertField(client, challengeId, entryTypeId, field, index);
      await writeAudit(client, access.challenge.group_id, challengeId, session.user.id,
        "entry_type.created", "entry_type", entryTypeId, null, { purpose: "progress", semanticKey: PAGE_COUNT_KEY });
      return { enabled: true, entryTypeId };
    }
    if (!active) return { enabled: false, entryTypeId: null };
    // Off deletes the page counts already logged, along with the type.
    await deleteEntryTypesHard(client, [active.id]);
    await writeAudit(client, access.challenge.group_id, challengeId, session.user.id,
      "entry_type.deleted", "entry_type", active.id, null, { purpose: "progress", semanticKey: PAGE_COUNT_KEY });
    return { enabled: false, entryTypeId: null };
  });
}
