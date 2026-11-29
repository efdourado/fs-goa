import assert from "node:assert/strict";
import { test } from "node:test";

import { checkinGroups, groupValuesInOrder, mainGroupOf, nextGroupKey, type GroupableItem } from "../app/goa/checkin-groups";
import { parseProgressTracking } from "../lib/progress-tracking";

const item = (id: string, position: number, day?: string): GroupableItem => ({
  id, position, catalogItem: { attributes: day === undefined ? [] : [{ key: "dia", value: day }] },
});
const items = [
  item("supino", 0, "Push"), item("remada", 1, "pull"), item("desenvolvimento", 2, " push "),
  item("agachamento", 3, "legs"), item("prancha", 4), item("barra", 5, "Pull"),
];

test("groups follow the saved order, then new values in list order, then Other; case and spaces don't split a group", () => {
  const groups = checkinGroups(items, { attributeKey: "dia", order: ["legs", "push"] });
  assert.deepEqual(groups.map((group) => [group.label, group.itemIds]), [
    ["legs", ["agachamento"]],
    ["push", ["supino", "desenvolvimento"]],
    ["pull", ["remada", "barra"]],
    [null, ["prancha"]],
  ]);
});

test("a saved value no item holds anymore is left out, and the order editor lists only values in use", () => {
  assert.deepEqual(checkinGroups(items, { attributeKey: "dia", order: ["arms"] }).map((group) => group.label), ["Push", "pull", "legs", null]);
  assert.deepEqual(groupValuesInOrder(items, "dia", ["pull"]), ["pull", "Push", "legs"]);
  assert.deepEqual(checkinGroups(items, { attributeKey: "missing", order: [] }).map((group) => group.key), [null], "a property no item has: one plain list");
});

test("the main group of a check-in is the one most of its items are in", () => {
  const groups = checkinGroups(items, { attributeKey: "dia", order: ["push", "pull", "legs"] });
  assert.equal(mainGroupOf(["supino", "barra", "remada"], groups), "pull");
  assert.equal(mainGroupOf(["supino", "remada"], groups), "push", "a tie goes to the earlier group");
  assert.equal(mainGroupOf(["prancha"], groups), null);
});

test("taking turns: after the last check-in's group, wrapping around, starting at the first", () => {
  const groups = checkinGroups(items, { attributeKey: "dia", order: ["push", "pull", "legs"] });
  assert.equal(nextGroupKey(groups, null), "push");
  assert.equal(nextGroupKey(groups, ["supino", "desenvolvimento"]), "pull");
  assert.equal(nextGroupKey(groups, ["agachamento"]), "push");
  assert.equal(nextGroupKey(groups, ["prancha"]), "push", "a check-in with only ungrouped items starts the cycle again");
});

test("the setting is validated and its order de-duplicated", () => {
  assert.deepEqual(parseProgressTracking({ picker: { attributeKey: "dia", order: ["Push", "push ", "Pull"], rotate: true } }).picker,
    { attributeKey: "dia", order: ["Push", "Pull"], rotate: true });
  assert.equal(parseProgressTracking({ picker: null }).picker, undefined, "null switches it off");
  assert.throws(() => parseProgressTracking({ picker: { attributeKey: "", order: [] } }));
  assert.throws(() => parseProgressTracking({ picker: { attributeKey: "dia", order: [""] } }));
});
