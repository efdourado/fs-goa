"use client";

import { StateButton } from "./state-button";

import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";

import { Dialog } from "./dialog";
import { useGoaFormat } from "./format";
import type { GroupSummary, Id } from "./types";
import { ShelfAddButton } from "./shelf";
import { ArrowField, cx } from "./ui";

export type Target = { personal: true } | { groupId: Id } | { newGroup: string };

const optionClass = "flex w-full cursor-pointer flex-col items-start gap-1 rounded-2xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25 disabled:cursor-not-allowed disabled:opacity-60";

/** "How do you want to start?": the guided chat (recommended) or building it by hand. */
function StartChoices({ onChat, onManual }: { onChat: () => void; onManual: () => void }) {
  const t = useTranslations("welcome");
  return (
    <div className="space-y-2.5 text-left">
      <StateButton type="button" onClick={onChat} className={cx(optionClass, "border-[var(--main)] bg-[var(--main-soft)]")}>
        <span className="flex w-full items-center justify-between gap-3">
          <strong className="text-base font-medium text-[var(--main-strong)]">{t("choose.chat")}</strong>
          <span className="rounded-full bg-[var(--main)] px-2.5 py-0.5 text-[11px] font-medium text-white">{t("choose.recommended")}</span>
        </span>
        <span className="text-sm leading-6 text-[var(--muted)]">{t("choose.chatBody")}</span>
      </StateButton>
      <StateButton type="button" onClick={onManual} className={cx(optionClass, "border-[var(--line)] hover:border-[var(--line-hover)]")}>
        <strong className="text-base font-medium">{t("choose.manual")}</strong>
        <span className="text-sm leading-6 text-[var(--muted)]">{t("choose.manualBody")}</span>
      </StateButton>
    </div>
  );
}

/**
 * The shelf's "+ Challenge" where it's already known who it's for (just you, or this group): it asks only how to
 * begin, the chat or by hand, the same choice as a new account's first step.
 */
export function NewChallengeButton({ label, onChat, onManual }: { label: string; onChat: () => void; onManual: () => void }) {
  const t = useTranslations("welcome");
  const [open, setOpen] = useState(false);
  return (
    <>
      <ShelfAddButton label={label} onClick={() => setOpen(true)} />
      {open ? (
        <Dialog title={t("choose.title")} onClose={() => setOpen(false)}>
          <StartChoices onChat={() => { setOpen(false); onChat(); }} onManual={() => { setOpen(false); onManual(); }} />
        </Dialog>
      ) : null}
    </>
  );
}

/**
 * Starting a challenge when it isn't known yet who it's for: how to begin (guided chat or by hand) and, by hand, who
 * it's for (just you, one of your groups, or a group made right here), so a group challenge never has to be started
 * over. Shared by a new account's round "+" and the "+ Create" menu.
 */
export function ChallengeStartDialog({
  groups,
  onQuickCreate,
  onCreateManually,
  onClose,
}: {
  /** The groups this person can create challenges in. */
  groups: GroupSummary[];
  /** The guided, tap-only way to a challenge (it asks who it's for itself). */
  onQuickCreate: () => void;
  /** The full creator, step by step, for the chosen target; a new group is made first. */
  onCreateManually: (target: Target) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations("welcome");
  const tq = useTranslations("quickCreate");
  const f = useGoaFormat();
  const [step, setStep] = useState<"how" | "where">("how");
  const [groupName, setGroupName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go(target: Target) {
    setBusy(true);
    setError(null);
    try {
      await onCreateManually(target);
      onClose();
    } catch (cause) {
      setError(f.error(cause));
    } finally {
      setBusy(false);
    }
  }

  function createGroup(event: FormEvent) {
    event.preventDefault();
    const name = groupName.trim();
    if (name) void go({ newGroup: name });
  }

  return (
    <Dialog title={step === "how" ? t("choose.title") : t("choose.whereTitle")} onClose={onClose} busy={busy}>
      {step === "how" ? (
        <StartChoices onChat={() => { onClose(); onQuickCreate(); }} onManual={() => setStep("where")} />
      ) : (
        <div className="space-y-2.5 text-left">
          <StateButton type="button" disabled={busy} onClick={() => void go({ personal: true })} className={cx(optionClass, "border-[var(--line)] hover:border-[var(--line-hover)]")}>
            <strong className="text-base font-medium">{tq("justMe")}</strong>
            <span className="text-sm leading-6 text-[var(--muted)]">{tq("justMeHint")}</span>
          </StateButton>
          {groups.map((group) => (
            <StateButton key={group.id} type="button" disabled={busy} onClick={() => void go({ groupId: group.id })} className={cx(optionClass, "border-[var(--line)] hover:border-[var(--line-hover)]")}>
              <strong className="text-base font-medium">{group.name}</strong>
              <span className="text-sm leading-6 text-[var(--muted)]">{tq("groupHint", { count: group.members?.length ?? 1 })}</span>
            </StateButton>
          ))}
          <form onSubmit={createGroup} className="rounded-2xl border border-dashed border-[var(--line)] p-4">
            <strong className="block text-base font-medium">{t("choose.newGroupTitle")}</strong>
            {/* The same pill as "invite by @username": type the name, the arrow makes the group and goes on. */}
            <ArrowField className="mt-3" value={groupName} onChange={setGroupName} maxLength={80} placeholder={tq("newGroupPlaceholder")} label={tq("newGroupPlaceholder")} submitLabel={t("choose.createAndGo")} disabled={busy} />
          </form>
          {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
        </div>
      )}
    </Dialog>
  );
}

/** The round action beside a brand-new account's greeting: opens the same start as "+ Create". */
export function WelcomePanel({
  groups,
  onQuickCreate,
  onCreateManually,
}: {
  /** The groups this person can create challenges in. */
  groups: GroupSummary[];
  onQuickCreate: () => void;
  onCreateManually: (target: Target) => Promise<void>;
}) {
  const t = useTranslations("welcome");
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex flex-none items-center">
        <StateButton
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t("starts.quick.cta")}
          title={t("starts.quick.cta")}
          className={roundPlusClass}
        >
          <PlusGlyph />
        </StateButton>
      </div>
      {open ? <ChallengeStartDialog groups={groups} onQuickCreate={onQuickCreate} onCreateManually={onCreateManually} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The green round "+" a page's title carries for its main action (the catalogue's new item, Home's create). */
export const roundPlusClass = "grid h-11 w-11 flex-none cursor-pointer place-items-center rounded-full bg-[var(--main)] text-white shadow-[var(--elevate-1)] transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25";

export function PlusGlyph({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}
