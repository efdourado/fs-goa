import type { SessionContext } from "./auth";
import { inTransaction, withClient } from "./db";
import { ApiError } from "./http";

const IMPACTS = new Set(["blocked", "effort", "minor", "idea"]);
const LOCALES = new Set(["pt-BR", "en", "es"]);
/** The largest honest body: four answers at their limits, every character 4 bytes, plus the small fields. */
export const FEEDBACK_MAX_BYTES = 40 * 1024;

/**
 * What reaches the inbox is plain text only: control characters, zero-width marks and the bidi overrides that
 * can make a line read backwards (or hide part of it) are dropped, line ends become `\n`, at most one blank line
 * in a row, and a one-line answer (where, what) loses its line breaks altogether.
 */
export function cleanFeedbackText(value: string, { singleLine = false } = {}): string {
  let clean = value
    .normalize("NFC")
    .replace(/\r\n?/gu, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu, "")
    .replace(/[\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/gu, "");
  clean = singleLine ? clean.replace(/\s+/gu, " ") : clean.replace(/[ \t]+\n/gu, "\n").replace(/\n{3,}/gu, "\n\n");
  return clean.trim();
}

function requiredText(body: Record<string, unknown>, key: string, max: number): string {
  const value = body[key];
  if (typeof value !== "string") throw new ApiError(400, "invalid_field", `${key} precisa ser texto.`);
  const clean = cleanFeedbackText(value, { singleLine: true });
  if (!clean || Array.from(clean).length > max) {
    throw new ApiError(400, "invalid_field", `${key} precisa ter entre 1 e ${max} caracteres.`);
  }
  return clean;
}

function optionalText(body: Record<string, unknown>, key: string, max: number): string | null {
  const value = body[key];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new ApiError(400, "invalid_field", `${key} precisa ser texto.`);
  const clean = cleanFeedbackText(value);
  if (!clean) return null;
  if (Array.from(clean).length > max) {
    throw new ApiError(400, "invalid_field", `${key} pode ter no máximo ${max} caracteres.`);
  }
  return clean;
}

function optionalBoolean(value: unknown): boolean | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "boolean") throw new ApiError(400, "invalid_field", "Valor booleano inválido.");
  return value;
}

/** The page it was sent from, only if it looks like one of ours: a short path, nothing else. */
function safeRoute(value: unknown): string | null {
  return typeof value === "string" && /^\/[A-Za-z0-9\-._~/]{0,199}$/u.test(value) ? value : null;
}

interface FeedbackContext {
  appVersion: string | null;
}

/**
 * A required answer counts once it has words in it: at least `min` characters with a letter or digit, so
 * "...", "?" or a single key mash don't reach the inbox. The form unlocks Send on the same rule.
 */
export function usefulFeedbackText(value: string, min: number): boolean {
  const clean = value.trim();
  return Array.from(clean).length >= min && /[\p{L}\p{N}]/u.test(clean);
}

/**
 * Stores a "how can we improve?" submission. Accepts an anonymous sender (no session). Never records group or
 * challenge content, only what the person typed plus the neutral context the client attached. How often anyone
 * may send is the route's job (per address, per account, and a daily ceiling for everyone signed out).
 *
 * Two quiet refusals answer like a success, so a script learns nothing from them: the hidden `website` field
 * (a trap only a bot fills in) and the very same answers already received in the last day.
 */
export async function submitFeedback(
  session: SessionContext | null,
  body: Record<string, unknown>,
  context: FeedbackContext,
): Promise<{ ok: true }> {
  const area = requiredText(body, "area", 400);
  const goal = requiredText(body, "goal", 400);
  if (!usefulFeedbackText(area, 2) || !usefulFeedbackText(goal, 5)) {
    throw new ApiError(400, "feedback_too_short", "Conte um pouco mais: onde você estava e o que tentava fazer.");
  }
  const impact = typeof body.impact === "string" ? body.impact : "";
  if (!IMPACTS.has(impact)) throw new ApiError(400, "invalid_impact", "Selecione o impacto.");

  const succeeded = optionalBoolean(body.succeeded);
  let ease: number | null = null;
  if (body.ease !== undefined && body.ease !== null && body.ease !== "") {
    ease = Number(body.ease);
    if (!Number.isInteger(ease) || ease < 1 || ease > 5) {
      throw new ApiError(400, "invalid_ease", "A facilidade vai de 1 a 5.");
    }
  }

  const friction = optionalText(body, "friction", 4_000);
  const wish = optionalText(body, "wish", 4_000);
  const route = safeRoute(body.route);
  const locale = typeof body.locale === "string" && LOCALES.has(body.locale) ? body.locale : null;

  if (typeof body.website === "string" && body.website !== "") return { ok: true };

  await inTransaction(async (client) => {
    const repeated = await client.query(
      `SELECT 1 FROM feedback
        WHERE created_at > now() - interval '1 day' AND area = $1 AND goal = $2
          AND friction IS NOT DISTINCT FROM $3 AND wish IS NOT DISTINCT FROM $4
        LIMIT 1`,
      [area, goal, friction, wish],
    );
    if (repeated.rowCount) return;
    await client.query(
      `INSERT INTO feedback
        (id, user_id, route, app_version, locale, form_version,
         area, goal, succeeded, ease, friction, impact, wish, created_at)
       VALUES ($1,$2,$3,$4,$5,2,$6,$7,$8,$9,$10,$11,$12,now())`,
      [
        crypto.randomUUID(),
        session?.user.id ?? null,
        route,
        context.appVersion,
        locale,
        area,
        goal,
        succeeded,
        ease,
        friction,
        impact,
        wish,
      ],
    );
  });

  return { ok: true };
}

export const ADMIN_FEEDBACK_PAGE_SIZE = 30;

/**
 * `GET /api/admin/feedback?impact=&page=` — one page of the inbox, newest first, and how many there are of each
 * impact (for the drop-down). Every page is reachable: nothing is cut, since there is no search to find the rest.
 * It stays quick because the rate limits keep the table small (a few hundred rows a day at the very most) and
 * each page is an index range on `(impact, created_at)` or `created_at`, never a sort of the whole table.
 */
export async function adminFeedback(params: URLSearchParams = new URLSearchParams()) {
  const asked = params.get("impact") ?? "all";
  const impact = IMPACTS.has(asked) ? asked : "all";
  const requested = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  return withClient(async (client) => {
    const tally = await client.query<{ impact: string; count: number }>(
      "SELECT impact, count(*)::int AS count FROM feedback GROUP BY impact",
    );
    const counts: Record<string, number> = { all: 0, blocked: 0, effort: 0, minor: 0, idea: 0 };
    for (const row of tally.rows) {
      counts[row.impact] = row.count;
      counts.all += row.count;
    }
    const total = counts[impact] ?? 0;
    const pages = Math.max(1, Math.ceil(total / ADMIN_FEEDBACK_PAGE_SIZE));
    const page = Math.min(requested, pages);
    const result = await client.query<{
      id: string;
      created_at: Date;
      area: string;
      goal: string;
      impact: string;
      succeeded: boolean | null;
      ease: number | null;
      friction: string | null;
      wish: string | null;
      route: string | null;
      locale: string | null;
      username: string | null;
    }>(
      `SELECT f.id, f.created_at, f.area, f.goal, f.impact, f.succeeded, f.ease, f.friction,
              f.wish, f.route, f.locale, u.username
         FROM feedback f LEFT JOIN users u ON u.id = f.user_id
        WHERE ($1::text = 'all' OR f.impact = $1)
        ORDER BY f.created_at DESC, f.id DESC
        LIMIT $2 OFFSET $3`,
      [impact, ADMIN_FEEDBACK_PAGE_SIZE, (page - 1) * ADMIN_FEEDBACK_PAGE_SIZE],
    );
    return {
      page,
      pages,
      total,
      counts,
      items: result.rows.map((row) => ({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        area: row.area,
        goal: row.goal,
        impact: row.impact,
        succeeded: row.succeeded,
        ease: row.ease,
        friction: row.friction,
        wish: row.wish,
        route: row.route,
        locale: row.locale,
        username: row.username,
      })),
    };
  });
}
