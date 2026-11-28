"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Dialog, ModalActions } from "./dialog";
import { useGoaFormat } from "./format";
import { type CatalogScope, useCatalogLibraries } from "./libraries";
import { LibraryChoiceField } from "./library-choice";
import type { ChallengeLibraryRef, Id, LibraryPick } from "./types";
import { Button, labelClass, Select, SelectableCards, StatusMessage } from "./ui";

export type CopyDestination = { target: "personal" } | { targetGroupId: Id };

/**
 * The one copy dialog, for a template and for your own challenge alike: what comes along (the structure, never
 * the items), where it lands (just you, or a group you run) and, when the source draws from a library, which of
 * the destination's libraries the copy's items go to.
 */
export function CopyChallengeDialog({ title, submitLabel, origin, groups, onClose, onCopy }: {
  title: string;
  submitLabel: string;
  /** The source's library; null when it draws from none. */
  origin: Omit<ChallengeLibraryRef, "id"> | null;
  /** Groups the copy may land in; a full one is listed but cannot be picked. */
  groups: Array<{ id: Id; label: string; disabled?: boolean }>;
  onClose: () => void;
  onCopy: (destination: CopyDestination, library: LibraryPick | null) => Promise<void>;
}) {
  const t = useTranslations("templates");
  const f = useGoaFormat();
  const [where, setWhere] = useState<"personal" | "existing">("personal");
  const [targetId, setTargetId] = useState<Id>(() => groups.find((group) => !group.disabled)?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scope: CatalogScope | null = !origin ? null : where === "personal" ? "personal" : targetId ? { groupId: targetId } : null;
  const libraries = useCatalogLibraries(scope);
  // Per destination: a pick made for one group doesn't follow to another, whose libraries differ.
  const scopeKey = JSON.stringify(scope);
  const [picked, setPicked] = useState<{ scope: string; pick: LibraryPick } | null>(null);
  const library = picked?.scope === scopeKey ? picked.pick : null;
  const ready = (where === "personal" || Boolean(targetId)) && (!origin || Boolean(library));

  async function copy() {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      await onCopy(where === "personal" ? { target: "personal" } : { targetGroupId: targetId }, library);
    } catch (cause) {
      setError(f.error(cause));
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} onClose={onClose} busy={busy}>
      <form className="space-y-6" onSubmit={(event) => { event.preventDefault(); void copy(); }}>
        <p className="text-sm leading-6 text-[var(--muted)]">{t("copyWhat")}</p>
        <div>
          <p className={labelClass}>{t("whereLabel")}</p>
          <SelectableCards
            value={where}
            onChange={setWhere}
            disabled={busy}
            options={[
              // Just you first (and picked); a group only when you run one.
              { value: "personal" as const, label: t("whereMine"), hint: t("whereMineHint") },
              ...(groups.length ? [{ value: "existing" as const, label: t("whereExisting"), hint: t("whereExistingHint") }] : []),
            ]}
          />
          {where === "existing" ? (
            <Select className="mt-3" value={targetId} onChange={setTargetId} ariaLabel={t("whereExisting")} disabled={busy}
              options={groups.map((group) => ({ value: group.id, label: group.label, disabled: group.disabled }))} />
          ) : null}
        </div>
        {origin && scope ? (
          <LibraryChoiceField origin={origin} libraries={libraries.data} value={library} onChange={(pick) => setPicked({ scope: scopeKey, pick })} />
        ) : null}
        <StatusMessage error={error ?? libraries.error} />
        <ModalActions className="border-t border-[var(--line)] pt-4">
          <Button type="submit" disabled={busy || !ready}>{busy ? t("duplicating") : submitLabel}</Button>
        </ModalActions>
      </form>
    </Dialog>
  );
}
