"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { PreflightIssue } from "../../../lib/goa/challenges/preflight";
import { CopyChallengeDialog } from "../copy-challenge-dialog";
import { ConfirmDialog } from "../dialog";
import { useGoaFormat } from "../format";
import { SetupBlockerList } from "../setup-progress";
import type { ChallengeDetail, CopyResult, DuplicatePayload, Id } from "../types";
import { Button, ChallengeStatusBadge, PageHeading, StatusMessage, Toggle } from "../ui";
import { isChallengeScheduled, isLivingList } from "../utils";
import { PublicationPanel } from "./publication";

export type CopyTarget = { id: Id; name: string; challengeCount: number; challengeLimit: number };
type Target = CopyTarget;

/**
 * The switch starts a draft, closes an active round, or reopens a closed round.
 * A living list has no round to open or close, so it gets no box.
 */
export function ChallengeStatePanel({ challenge, blockers, canActivate, onRetryCheck, onTransition }: {
  challenge: ChallengeDetail;
  blockers?: PreflightIssue[];
  canActivate: boolean;
  onRetryCheck?: () => void;
  onTransition: (status: "active" | "closed") => Promise<void>;
}) {
  const t = useTranslations("adminChallenge");
  const tc = useTranslations("common");
  const tp = useTranslations("preflight");
  const f = useGoaFormat();
  const longDate: Intl.DateTimeFormatOptions = { day: "2-digit", month: "long", year: "numeric" };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (isLivingList(challenge)) return null;
  const isDraft = challenge.status === "draft";
  const isActive = challenge.status === "active";
  const scheduled = isChallengeScheduled(challenge.status, challenge.startsOn, challenge.submissionMode);
  const hint = isDraft ? t("stateDraft")
    : scheduled ? t("stateScheduled", { date: f.date(challenge.startsOn, longDate) })
      : isActive ? t("stateActive") : t("stateClosed");

  async function setActive(active: boolean) {
    setBusy(true); setError(null);
    try {
      await onTransition(active ? "active" : "closed");
    } catch (cause) { setError(f.error(cause)); } finally { setBusy(false); }
  }

  return (
    <section className="rounded-[20px] border border-[var(--line)] p-5 sm:p-6">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2.5 text-lg font-medium tracking-tight">
            <ChallengeStatusBadge status={challenge.status} startsOn={challenge.startsOn} submissionMode={challenge.submissionMode} />
            {t("stateTitle")}
          </h2>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]" aria-live="polite">{busy ? tc("saving") : hint}</p>
        </div>
        <Toggle className="flex-none" checked={isActive} disabled={busy || (isDraft && !canActivate)} onChange={(active) => void setActive(active)} ariaLabel={t("activeToggle")} />
      </div>
      {onRetryCheck ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="text-sm text-[var(--danger)]" role="alert">{tp("loadError")}</p>
          <Button variant="secondary" onClick={onRetryCheck}>{tp("recheck")}</Button>
        </div>
      ) : null}
      {isDraft && blockers?.length ? (
        <div className="mt-4"><SetupBlockerList issues={blockers} /></div>
      ) : null}
      <StatusMessage error={error} />
    </section>
  );
}

/**
 * Platform admins: the challenge in (or out of) the public template gallery, a switch like the public page's. The
 * box has its top-right corner folded down in ink: only the platform's admins ever see it.
 */
function TemplatePanel({ challenge, onPublish, onUnpublish }: {
  challenge: ChallengeDetail;
  onPublish: () => Promise<void>;
  onUnpublish: () => Promise<void>;
}) {
  const tx = useTranslations("managementUX");
  const f = useGoaFormat();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function turn(on: boolean) {
    setBusy(true); setError(null);
    try { await (on ? onPublish() : onUnpublish()); } catch (cause) { setError(f.error(cause)); } finally { setBusy(false); }
  }

  return (
    <section className="relative overflow-hidden rounded-[20px] border border-[var(--line)] p-5 sm:p-6">
      {/* A dog-ear: the top-right corner folded down in ink, the mark of a setting only Goa's admins see. */}
      <span role="img" aria-label={tx("adminOnly")} title={tx("adminOnly")} className="absolute right-0 top-0 h-4 w-4 rounded-bl-[4px] bg-[linear-gradient(225deg,var(--canvas)_50%,var(--ink)_50%)]" />
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-medium tracking-tight">{tx("menuTemplateTitle")}</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]">{tx("menuTemplateHint")}</p>
        </div>
        <Toggle className="mt-1 flex-none" checked={Boolean(challenge.publishedAsTemplate)} disabled={busy} onChange={(on) => void turn(on)} ariaLabel={tx("menuTemplateTitle")} />
      </div>
      <StatusMessage error={error} />
    </section>
  );
}

/**
 * Manage's Settings tab: what applies to the challenge as a whole, each with its controls in place: the public page
 * and the template gallery (platform admins). Copying and deleting live in the challenge's own options menu.
 */
export function ChallengeSettings({ challenge, isPlatformAdmin, onPublishTemplate, onUnpublishTemplate, onPublish, onUnpublish }: {
  challenge: ChallengeDetail;
  isPlatformAdmin: boolean;
  onPublishTemplate: () => Promise<void>;
  onUnpublishTemplate: () => Promise<void>;
  onPublish: (payload: Record<string, unknown>) => Promise<{ url?: string | null } | undefined>;
  onUnpublish: () => Promise<void>;
}) {
  const tx = useTranslations("managementUX");
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeading title={tx("settingsTitle")} />
      <div className="space-y-4">
        <PublicationPanel challenge={challenge} onPublish={onPublish} onUnpublish={onUnpublish} />
        {isPlatformAdmin ? (
          <TemplatePanel challenge={challenge} onPublish={onPublishTemplate} onUnpublish={onUnpublishTemplate} />
        ) : null}
      </div>
    </div>
  );
}

/** Copying a challenge to a group and library: the same dialog a template's copy opens (see templates.tsx). */
export function ChallengeCopyDialog({ challenge, duplicateTargets, onDuplicate, onOpenCopy, onClose }: {
  challenge: ChallengeDetail; duplicateTargets: Target[];
  onDuplicate: (payload: DuplicatePayload) => Promise<CopyResult>;
  onOpenCopy: (challengeId: Id) => void;
  onClose: () => void;
}) {
  const t = useTranslations("adminChallenge");
  const tx = useTranslations("managementUX");
  return (
    <CopyChallengeDialog
      title={tx("copyDialogTitle")}
      submitLabel={t("reuseSubmit")}
      origin={challenge.libraries?.[0] ?? null}
      groups={duplicateTargets.map((target) => {
        const full = target.challengeCount >= target.challengeLimit;
        return { id: target.id, disabled: full, label: t("reuseTargetOption", { name: target.name, count: target.challengeCount, limit: target.challengeLimit }) + (full ? t("reuseTargetFull") : "") };
      })}
      onClose={onClose}
      onCopy={async (destination, library) => {
        const result = await onDuplicate({ title: challenge.title, ...destination, ...(library ? { library } : {}) });
        onClose();
        if (result.challengeId) onOpenCopy(result.challengeId);
      }}
    />
  );
}

/** Deleting a challenge, asked once (a template says it leaves the gallery too). */
export function ChallengeDeleteDialog({ challenge, onDelete, onClose }: { challenge: ChallengeDetail; onDelete: () => Promise<void>; onClose: () => void }) {
  const t = useTranslations("adminChallenge");
  return (
    <ConfirmDialog
      title={t("deleteTitle")}
      body={challenge.publishedAsTemplate ? <>{t("deleteBody")} {t("deleteBodyTemplateWarning")}</> : t("deleteBody")}
      danger
      onClose={onClose}
      onConfirm={async () => { await onDelete(); onClose(); }}
    />
  );
}
