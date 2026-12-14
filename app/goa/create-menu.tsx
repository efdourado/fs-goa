"use client";

import { StateButton } from "./state-button";

import { useTranslations } from "next-intl";
import { type CSSProperties, type FormEvent, type ReactNode, useState } from "react";

import { Dialog, ModalActions } from "./dialog";
import { useGoaFormat } from "./format";
import type { GroupSummary } from "./types";
import { Button, cx, Field, inputClass, StatusMessage } from "./ui";
import { ChallengeStartDialog, PlusGlyph, roundPlusClass, type Target } from "./welcome";

/** Naming a new group, in a modal: from "+ Create", or from Home's empty groups shelf. */
export function GroupCreateDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string) => Promise<void> }) {
  const t = useTranslations("dashboard");
  const f = useGoaFormat();
  const [groupName, setGroupName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = groupName.trim();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(name);
      onClose();
    } catch (cause) {
      setError(f.error(cause));
      setBusy(false);
    }
  }

  return (
    <Dialog title={t("createGroup")} busy={busy} onClose={onClose}>
      <form className="space-y-5" onSubmit={submit}>
        <Field label={t("groupNameLabel")}>
          <input className={inputClass} name="name" value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder={t("groupNamePlaceholder")} required maxLength={100} disabled={busy} />
        </Field>
        <StatusMessage error={error} />
        <ModalActions className="border-t border-[var(--line)] pt-4">
          <Button type="submit" disabled={busy || !name}>{busy ? t("creating") : t("create")}</Button>
        </ModalActions>
      </form>
    </Dialog>
  );
}

/** A new group: a person with a "+", someone to bring in. */
function GroupGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="10" cy="8.5" r="3.5" /><path d="M3.5 19.5c.9-3.4 3.4-5.2 6.5-5.2 1.6 0 3 .5 4.1 1.4" /><path d="M18 13.5v6M15 16.5h6" />
    </svg>
  );
}

/** One choice in "+ Create": a plain card in graphite; its own colour shows only on hover or focus, in the icon and the border. */
function CreateChoice({ color, icon, label, hint, onClick }: { color: string; icon: ReactNode; label: string; hint: string; onClick: () => void }) {
  return (
    <StateButton
      type="button"
      onClick={onClick}
      style={{ "--choice": color } as CSSProperties}
      className="group flex w-full cursor-pointer flex-col items-start gap-3.5 rounded-2xl border border-[var(--line)] p-4 text-left transition hover:-translate-y-0.5 hover:border-[var(--choice)] focus-visible:border-[var(--choice)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25"
    >
      <span className="text-[var(--muted)] transition-colors group-hover:text-[var(--choice)] group-focus-visible:text-[var(--choice)] [&_svg]:h-6 [&_svg]:w-6">
        {icon}
      </span>
      <span className="min-w-0">
        <strong className="block text-base font-medium">{label}</strong>
        <span className="block text-sm text-[var(--muted)]">{hint}</span>
      </span>
    </StateButton>
  );
}

/**
 * "+ Create": one place to start something new. The "+" opens a small dialog asking what to create, a challenge or a
 * group; picking one closes it and opens that one's own next step (how and for whom, or the group's name). On a
 * computer the "+" sits in the header right after Updates, like its neighbours; on a phone it is the green round "+"
 * at the end of Home's title row, like the catalogue's.
 */
export function CreateMenu({
  variant,
  groups,
  canCreateGroup,
  onQuickCreate,
  onCreateManually,
  onCreateGroup,
  className,
}: {
  variant: "header" | "round";
  /** The groups this person can create challenges in. */
  groups: GroupSummary[];
  /** False at the account's group limit: "New group" isn't offered. */
  canCreateGroup: boolean;
  onQuickCreate: () => void;
  onCreateManually: (target: Target) => Promise<void>;
  onCreateGroup: (name: string) => Promise<void>;
  className?: string;
}) {
  const t = useTranslations("nav");
  const [dialog, setDialog] = useState<"choose" | "challenge" | "group" | null>(null);

  return (
    <div className={className}>
      <StateButton
        type="button"
        onClick={() => setDialog("choose")}
        aria-label={t("create")}
        title={t("create")}
        aria-haspopup="dialog"
        className={variant === "round" ? roundPlusClass : cx(
          "grid h-9 w-9 cursor-pointer place-items-center rounded-xl text-[var(--muted)] transition hover:bg-[var(--wash)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25",
          dialog && "bg-[var(--wash)] text-[var(--ink)]",
        )}
      >
        <PlusGlyph className={variant === "round" ? "h-4 w-4" : "h-[18px] w-[18px]"} />
      </StateButton>
      {dialog === "choose" ? (
        <Dialog title={t("createTitle")} onClose={() => setDialog(null)}>
          <div className={cx("grid gap-3", canCreateGroup && "grid-cols-2")}>
            <CreateChoice color="var(--main)" icon={<PlusGlyph />} label={t("newChallenge")} hint={t("newChallengeHint")} onClick={() => setDialog("challenge")} />
            {canCreateGroup ? <CreateChoice color="var(--status-open)" icon={<GroupGlyph />} label={t("newGroup")} hint={t("newGroupHint")} onClick={() => setDialog("group")} /> : null}
          </div>
        </Dialog>
      ) : null}
      {dialog === "challenge" ? (
        <ChallengeStartDialog groups={groups} onQuickCreate={onQuickCreate} onCreateManually={onCreateManually} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "group" ? <GroupCreateDialog onClose={() => setDialog(null)} onCreate={onCreateGroup} /> : null}
    </div>
  );
}
