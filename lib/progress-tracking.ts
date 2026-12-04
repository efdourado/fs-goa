import { parseResultPresentation, type ResultPresentation } from "./result-presentation";

export interface ComparisonRule {
  direction: "higher" | "lower" | "descriptive" | "target";
  target?: number;
  /** Compare with earlier records having the same value in this other field. */
  contextFieldId?: string;
}

/** Shared contract for the saved rules and the results that explain them. */
export interface ProgressTracking {
  results?: ResultPresentation;
  performance?: {
    mode: "product" | "separate";
    fieldIds: string[];
    sessionAggregation?: "best" | "sum";
    rules?: Record<string, ComparisonRule>;
    /** Optional existing field identifying a set/attempt. Never inferred from row order. */
    seriesFieldId?: string;
  };
  consistency?: {
    target: number;
    periodDays: number;
    count: "sessions" | "days";
  } | null;
  /** A check-in with items: its picker grouped by one text property of the library (absent = a plain list). */
  picker?: CheckinPicker;
}

export interface CheckinPicker {
  /** The library property's key (its semantic key), as items carry it in `catalogItem.attributes`. */
  attributeKey: string;
  /** The groups' order, as the admin set it; values found later go after these. */
  order: string[];
  /** Groups take turns: a new check-in opens on the group after the last one's. */
  rotate: boolean;
}

/** How a group's value is compared: "Push", "push" and " push " are the same group. */
export function groupKey(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export function parseProgressTracking(raw: unknown): ProgressTracking {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid progress tracking settings");
  const value = raw as Record<string, unknown>;
  const result: ProgressTracking = {};
  if (value.results !== undefined) result.results = parseResultPresentation(value.results);
  if (value.performance !== undefined) {
    const p = value.performance as Record<string, unknown> | null;
    if (!p || !["product", "separate"].includes(String(p.mode)) || !Array.isArray(p.fieldIds)
      || p.fieldIds.length > 20 || p.fieldIds.some((id) => typeof id !== "string")
      || new Set(p.fieldIds).size !== p.fieldIds.length
      || (p.mode === "product" && p.fieldIds.length < 2)) throw new Error("Choose at least two numeric properties for workload");
    if (p.sessionAggregation !== undefined && !["best", "sum"].includes(String(p.sessionAggregation))) throw new Error("Choose how to combine session records");
    result.performance = { sessionAggregation: p.sessionAggregation === "sum" ? "sum" : "best", mode: p.mode as "product" | "separate", fieldIds: p.fieldIds as string[] };
    if (p.seriesFieldId !== undefined) {
      if (typeof p.seriesFieldId !== "string" || !p.seriesFieldId || p.fieldIds.includes(p.seriesFieldId)) throw new Error("Choose a separate set or attempt property");
      result.performance.seriesFieldId = p.seriesFieldId;
    }
    if (p.rules !== undefined) {
      if (!p.rules || typeof p.rules !== "object" || Array.isArray(p.rules) || Object.keys(p.rules).length > 20) throw new Error("Invalid comparison rules");
      const rules: Record<string, ComparisonRule> = Object.create(null);
      for (const [id, rawRule] of Object.entries(p.rules)) {
        const rule = rawRule as ComparisonRule | null;
        if (!id || id === p.seriesFieldId || !rule || !["higher", "lower", "descriptive", "target"].includes(rule.direction)
          || (rule.direction === "target" && (typeof rule.target !== "number" || !Number.isFinite(rule.target)))
          || (rule.contextFieldId !== undefined && (typeof rule.contextFieldId !== "string" || !rule.contextFieldId || rule.contextFieldId === id || rule.contextFieldId === p.seriesFieldId))) throw new Error("Choose a valid comparison rule");
        rules[id] = { direction: rule.direction, ...(rule.direction === "target" ? {target: rule.target} : {}), ...(rule.contextFieldId ? { contextFieldId: rule.contextFieldId } : {}) };
      }
      result.performance.rules = { ...rules };
    }
  }
  if (value.consistency != null) {
    const c = value.consistency as Record<string, unknown>;
    if (!Number.isInteger(c.target) || Number(c.target) < 1 || Number(c.target) > 1000
      || !Number.isInteger(c.periodDays) || Number(c.periodDays) < 1 || Number(c.periodDays) > 366
      || !["sessions", "days"].includes(String(c.count))
      || (c.count === "days" && Number(c.target) > Number(c.periodDays))) throw new Error("Choose a valid consistency goal");
    result.consistency = { target: Number(c.target), periodDays: Number(c.periodDays), count: c.count as "sessions" | "days" };
  } else result.consistency = null;
  if (value.picker != null) {
    const p = value.picker as Record<string, unknown>;
    if (typeof p !== "object" || Array.isArray(p) || typeof p.attributeKey !== "string" || !p.attributeKey.trim() || p.attributeKey.length > 100
      || !Array.isArray(p.order) || p.order.length > 100 || p.order.some((group) => typeof group !== "string" || !group.trim() || group.length > 120)
      || (p.rotate !== undefined && typeof p.rotate !== "boolean")) throw new Error("Choose a property to group the items by");
    const seen = new Set<string>();
    const order = (p.order as string[]).map((group) => group.trim().replace(/\s+/g, " ")).filter((group) => {
      const key = groupKey(group);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    result.picker = { attributeKey: p.attributeKey.trim(), order, rotate: p.rotate === true };
  }
  return result;
}

export interface TrackingField { id?: string; key: string; label: string; type: string; config?: { unit?: string | null } }
/** Workload is explicit. Numeric fields alone cannot tell us whether reps are per set or a session total. */
export function performancePlans(fields: TrackingField[], settings?: ProgressTracking["performance"]) {
  const numeric = fields.filter((f) => f.id && f.type === "number" && f.id !== settings?.seriesFieldId);
  const selected = settings?.fieldIds.length ? numeric.filter((f) => settings.fieldIds.includes(f.id!)) : numeric;
  const separate = selected.map((f) => ({ fields: [f], product: false, rule: settings?.rules?.[f.id!] }));
  const formula = settings?.mode === "product" && selected.length === settings.fieldIds.length && selected.length >= 2
    ? [{ fields: selected, product: true, rule: undefined }] : [];
  return [...formula, ...separate];
}

export const comparisonScore = (value: number, rule?: ComparisonRule): number => rule?.direction === "lower" ? -value : rule?.direction === "target" ? -Math.abs(value - rule.target!) : value;

/** Zero has no percentage baseline. Descriptive values report raw change without judging improvement. */
export function progressChange(first: number, current: number, rule?: ComparisonRule): number | null {
  if (rule?.direction === "target") {
    const distance = Math.abs(first - rule.target!);
    return distance ? Math.round(100 * (distance - Math.abs(current - rule.target!)) / distance) : null;
  }
  return first === 0 ? null : Math.round(100 * (current - first) / Math.abs(first)) * (rule?.direction === "lower" ? -1 : 1);
}

const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400000);
/**
 * Each period scores up to its target. A finished period counts whether met or not; the open one counts only
 * once it is met (it can't be undone), never as an early failure. A last period cut short by the challenge's end
 * asks only its share of the target. A period length or target below one (a field being retyped) can't loop.
 */
export function consistencyProgress(days: string[], from: string, to: string, goal: NonNullable<ProgressTracking["consistency"]>, closed: boolean, endsOn?: string | null) {
  const periodDays = Math.max(1, Math.floor(goal.periodDays) || 1);
  const target = Math.max(1, Math.floor(goal.target) || 1);
  const start = dayNumber(from);
  const end = dayNumber(to);
  // Where the last period is cut short: the day it closed, else the planned end date.
  const last = closed ? end : endsOn ? dayNumber(endsOn) : Infinity;
  const currentIndex = Math.max(0, Math.floor((end - start) / periodDays));
  const counts = new Map<number, number>();
  for (const day of goal.count === "days" ? [...new Set(days)] : days) {
    const index = Math.floor((dayNumber(day) - start) / periodDays);
    if (index >= 0 && dayNumber(day) <= end) counts.set(index, (counts.get(index) ?? 0) + 1);
  }
  const targetOf = (index: number) => {
    const first = start + index * periodDays;
    const length = Math.max(1, Math.min(first + periodDays - 1, last) - first + 1);
    if (length >= periodDays) return target;
    const share = Math.max(1, Math.ceil(target * length / periodDays));
    return goal.count === "days" ? Math.min(share, length) : share;
  };
  // An end date includes its final day. A partial final period is settled when the challenge ends.
  const completed = closed ? currentIndex + 1 : currentIndex;
  let attained = 0;
  let asked = 0;
  let met = 0;
  for (let i = 0; i < completed; i++) {
    const wanted = targetOf(i);
    const got = Math.min(wanted, counts.get(i) ?? 0);
    attained += got;
    asked += wanted;
    if (got >= wanted) met += 1;
  }
  const current = closed ? null : counts.get(currentIndex) ?? 0;
  const currentTarget = closed ? null : targetOf(currentIndex);
  const currentMet = current !== null && currentTarget !== null && current >= currentTarget;
  if (currentMet) { attained += currentTarget; asked += currentTarget; }
  return { value: asked ? Math.round(100 * attained / asked) : null,
    current, currentTarget, currentMet, target, periodDays, completed, met };
}
