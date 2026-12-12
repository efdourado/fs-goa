import type { SessionContext } from "./auth";
import { inTransaction, withClient } from "./db";
import { ApiError, stringValue } from "./http";

const IMPACTS = new Set(["blocked", "effort", "minor", "idea"]);
const HOURLY_CAP = 20;

function optionalText(body: Record<string, unknown>, key: string, max: number): string | null {
  const value = body[key];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new ApiError(400, "invalid_field", `${key} precisa ser texto.`);
  const clean = value.trim();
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

interface FeedbackContext {
  appVersion: string | null;
}

/**
 * Stores a "how can we improve?" submission. Accepts an anonymous sender (no
 * session). Never records group/challenge content — only what the person typed
 * plus the neutral context the client attached.
 */
/**
 * A required answer counts once it has words in it: at least `min` characters with a letter or digit, so
 * "...", "?" or a single key mash don't reach the inbox. The form unlocks Send on the same rule.
 */
export function usefulFeedbackText(value: string, min: number): boolean {
  const clean = value.trim();
  return Array.from(clean).length >= min && /[\p{L}\p{N}]/u.test(clean);
}

export async function submitFeedback(
  session: SessionContext | null,
  body: Record<string, unknown>,
  context: FeedbackContext,
): Promise<{ ok: true }> {
  const area = stringValue(body, "area", { min: 1, max: 400 })!;
  const goal = stringValue(body, "goal", { min: 1, max: 400 })!;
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

  const route = optionalText(body, "route", 200);
  const locale = optionalText(body, "locale", 20);

  await inTransaction(async (client) => {
    if (session) {
      const recent = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM feedback
          WHERE user_id = $1 AND created_at > now() - interval '1 hour'`,
        [session.user.id],
      );
      if ((recent.rows[0]?.count ?? 0) >= HOURLY_CAP) {
        throw new ApiError(429, "feedback_throttled", "Você já enviou bastante coisa por agora. Volte em uma hora.");
      }
    }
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

export async function adminFeedback() {
  return withClient(async (client) => {
    const result = await client.query<{
      id: string;
      created_at: Date;
      resolved_at: Date | null;
      area: string;
      goal: string;
      impact: string;
      succeeded: boolean | null;
      ease: number | null;
      friction: string | null;
      wish: string | null;
      route: string | null;
      username: string | null;
    }>(
      `SELECT f.id, f.created_at, f.resolved_at, f.area, f.goal, f.impact, f.succeeded, f.ease, f.friction,
              f.wish, f.route, u.username
         FROM feedback f LEFT JOIN users u ON u.id = f.user_id
        ORDER BY f.created_at DESC
        LIMIT 300`,
    );
    return {
      items: result.rows.map((row) => ({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
        area: row.area,
        goal: row.goal,
        impact: row.impact,
        succeeded: row.succeeded,
        ease: row.ease,
        friction: row.friction,
        wish: row.wish,
        route: row.route,
        username: row.username,
      })),
    };
  });
}

/** Marks a feedback item resolved, or opens it again. */
export async function setFeedbackResolved(body: Record<string, unknown>) {
  const id = stringValue(body, "id", { min: 1, max: 100 })!;
  const resolved = body.resolved === true;
  return withClient(async (client) => {
    const result = await client.query(
      `UPDATE feedback SET resolved_at = ${resolved ? "coalesce(resolved_at, now())" : "NULL"} WHERE id = $1`,
      [id],
    );
    if (!result.rowCount) throw new ApiError(404, "not_found", "Feedback não encontrado.");
    return { id, resolved };
  });
}
