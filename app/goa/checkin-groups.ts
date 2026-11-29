import { type CheckinPicker, groupKey } from "../../lib/progress-tracking";

/** What the grouping reads of an item: its id, list position and the library values it carries. */
export interface GroupableItem {
  id: string;
  position?: number | null;
  catalogItem?: { attributes?: Array<{ key: string; value: string | number | boolean }> } | null;
}

export interface CheckinGroup {
  /** `groupKey` of the value; `null` for "Other" (items with no value). */
  key: string | null;
  /** The value as written (the admin's spelling, else the first item's). */
  label: string | null;
  itemIds: string[];
}

/** The item's value for the property, as typed, or null when it has none. */
export function groupValueOf(item: GroupableItem, attributeKey: string): string | null {
  const found = item.catalogItem?.attributes?.find((attribute) => attribute.key === attributeKey);
  if (!found || typeof found.value !== "string") return null;
  const value = found.value.trim().replace(/\s+/g, " ");
  return value ? value : null;
}

/**
 * The picker's groups, in the order the admin set; values not in it follow in list order, and "Other" (no value)
 * comes last. Groups with no item are left out.
 */
export function checkinGroups(items: GroupableItem[], picker: Pick<CheckinPicker, "attributeKey" | "order">): CheckinGroup[] {
  const sorted = [...items].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const groups = new Map<string, CheckinGroup>();
  for (const label of picker.order) groups.set(groupKey(label), { key: groupKey(label), label, itemIds: [] });
  const other: CheckinGroup = { key: null, label: null, itemIds: [] };
  for (const item of sorted) {
    const value = groupValueOf(item, picker.attributeKey);
    if (!value) { other.itemIds.push(item.id); continue; }
    const key = groupKey(value);
    const group = groups.get(key) ?? { key, label: value, itemIds: [] };
    group.itemIds.push(item.id);
    groups.set(key, group);
  }
  return [...groups.values(), other].filter((group) => group.itemIds.length);
}

/** The distinct values the items hold, in the saved order first, then as they first appear in the list. */
export function groupValuesInOrder(items: GroupableItem[], attributeKey: string, savedOrder: string[] = []): string[] {
  return checkinGroups(items, { attributeKey, order: savedOrder }).flatMap((group) => (group.label ? [group.label] : []));
}

/** The group most of a check-in's items belong to (ties: the earlier group); null when none has a group. */
export function mainGroupOf(itemIds: string[], groups: CheckinGroup[]): string | null {
  let best: { key: string; count: number } | null = null;
  for (const group of groups) {
    if (group.key === null) continue;
    const count = itemIds.filter((id) => group.itemIds.includes(id)).length;
    if (count > 0 && (!best || count > best.count)) best = { key: group.key, count };
  }
  return best?.key ?? null;
}

/**
 * Which group a new check-in opens on when groups take turns: the one after the last check-in's main group (from
 * the last back to the first); the first group when there's no earlier check-in to follow. Never "Other".
 */
export function nextGroupKey(groups: CheckinGroup[], lastItemIds: string[] | null): string | null {
  const named = groups.filter((group) => group.key !== null);
  if (!named.length) return null;
  const last = lastItemIds ? mainGroupOf(lastItemIds, named) : null;
  if (last === null) return named[0].key;
  const index = named.findIndex((group) => group.key === last);
  return named[(index + 1) % named.length].key;
}
