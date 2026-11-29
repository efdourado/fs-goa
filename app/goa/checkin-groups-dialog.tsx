"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import type { CheckinPicker } from "../../lib/progress-tracking";
import { checkinGroups, groupValuesInOrder, type GroupableItem } from "./checkin-groups";
import { FormDialog } from "./dialog";
import { useGoaFormat } from "./format";
import { StateButton } from "./state-button";
import type { LibraryProperty } from "./types";
import { ChevronIcon, Field, labelClass, rowIconClass, Select, Toggle } from "./ui";

/** The text properties a check-in's items can be grouped by (a custom property of one of its libraries). */
export function groupableProperties(propertiesByKind: Map<string, LibraryProperty[]>): Array<{ key: string; label: string }> {
  const seen = new Set<string>();
  return [...propertiesByKind.values()].flat().flatMap((property) => {
    if (property.storage !== "attribute" || property.type !== "text" || property.hidden || !property.attributeKey || seen.has(property.attributeKey)) return [];
    seen.add(property.attributeKey);
    return [{ key: property.attributeKey, label: property.label ?? property.attributeKey }];
  });
}

/**
 * "Group in the check-in": which library property splits the picker into groups, the groups' order, and whether
 * they take turns (each new check-in opening on the group after the last one's).
 */
export function CheckinGroupsDialog({ items, properties, picker, onSave, onClose }: {
  items: GroupableItem[];
  properties: Array<{ key: string; label: string }>;
  picker: CheckinPicker | undefined;
  onSave: (picker: CheckinPicker | null) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations("checkinGroups");
  const f = useGoaFormat();
  const savedMissing = Boolean(picker && !properties.some((property) => property.key === picker.attributeKey));
  const [enabled, setEnabled] = useState(Boolean(picker) && !savedMissing);
  const [attributeKey, setAttributeKey] = useState(() => (picker && !savedMissing ? picker.attributeKey : properties[0]?.key ?? ""));
  const [order, setOrder] = useState(() => (attributeKey ? groupValuesInOrder(items, attributeKey, picker?.attributeKey === attributeKey ? picker.order : []) : []));
  const [rotate, setRotate] = useState(picker?.rotate ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ungrouped = attributeKey ? checkinGroups(items, { attributeKey, order }).find((group) => group.key === null)?.itemIds.length ?? 0 : 0;
  const next: CheckinPicker | null = enabled && attributeKey ? { attributeKey, order, rotate } : null;
  const dirty = JSON.stringify(next) !== JSON.stringify(picker && !savedMissing ? { attributeKey: picker.attributeKey, order: groupValuesInOrder(items, picker.attributeKey, picker.order), rotate: picker.rotate } : null);

  function pick(key: string) {
    setAttributeKey(key);
    setOrder(groupValuesInOrder(items, key, picker?.attributeKey === key ? picker.order : []));
  }
  function move(index: number, delta: number) {
    setOrder((current) => {
      const list = [...current];
      [list[index], list[index + delta]] = [list[index + delta], list[index]];
      return list;
    });
  }
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSave(next);
      onClose();
    } catch (cause) {
      setError(f.error(cause));
      setBusy(false);
    }
  }

  return (
    <FormDialog title={t("title")} dirty={dirty} busy={busy} error={error} onCancel={onClose} onSubmit={save} submitDisabled={enabled && !attributeKey}>
      <p className="text-sm leading-6 text-[var(--muted)]">{t("intro")}</p>
      {savedMissing ? <p className="text-sm leading-6 text-[var(--warn)]">{t("propertyGone")}</p> : null}
      {!properties.length ? (
        <p className="rounded-2xl bg-[var(--wash)] px-4 py-3 text-sm leading-6 text-[var(--muted)]">{t("noProperty")}</p>
      ) : (
        <>
          <Toggle checked={enabled} onChange={setEnabled} label={t("title")} className="!items-center !rounded-full !px-5" />
          {enabled ? (
            <>
              <Field label={t("property")}>
                <Select value={attributeKey} onChange={pick} ariaLabel={t("property")} options={properties.map((property) => ({ value: property.key, label: property.label }))} />
              </Field>
              <div>
                <p className={labelClass}>{t("order")}</p>
                {order.length ? (
                  <ol className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)]">
                    {order.map((group, index) => (
                      <li key={group} className="flex min-h-12 items-center gap-2 pl-4 pr-2">
                        <span className="w-5 text-xs tabular-nums text-[var(--muted)]">{index + 1}</span>
                        <span className="min-w-0 flex-1 truncate text-sm">{group}</span>
                        <StateButton type="button" className={rowIconClass} disabled={index === 0} onClick={() => move(index, -1)} aria-label={t("moveUp", { group })}><ChevronIcon dir="up" /></StateButton>
                        <StateButton type="button" className={rowIconClass} disabled={index === order.length - 1} onClick={() => move(index, 1)} aria-label={t("moveDown", { group })}><ChevronIcon dir="down" /></StateButton>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-sm text-[var(--muted)]">{t("noValues")}</p>
                )}
                {ungrouped ? <p className="mt-2 text-xs text-[var(--muted)]">{t("ungrouped", { count: ungrouped })}</p> : null}
              </div>
              <Toggle checked={rotate} onChange={setRotate} label={t("rotate")} className="!items-center !rounded-full !px-5" />
            </>
          ) : null}
        </>
      )}
    </FormDialog>
  );
}
