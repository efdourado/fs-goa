"use client";

import { StateButton } from "../state-button";

import { useTranslations } from "next-intl";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";

import { API_PATHS, apiRequest } from "../api";
import { Dialog, ModalActions } from "../dialog";
import { useGoaFormat } from "../format";
import { type CatalogScope, useCatalogLibraries } from "../libraries";
import { LibraryChoiceField } from "../library-choice";
import { SettingsMenu } from "../SettingsMenu";
import { PublishedTemplates } from "../template-gallery";
import type {
  ChallengeDetail,
  GroupSummary,
  Id,
  LibraryPick,
  User,
} from "../types";
import { BackButton, Brand, Button, CircleMinusIcon, CirclePinIcon, labelClass, PageHeading, Select, SelectableCards, SlidersIcon, StatusMessage } from "../ui";
import { ParticipantChallengeScreen } from "./participant-challenge";

function UserPlusIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-[18px] w-[18px] flex-none" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <circle cx="8" cy="6.75" r="3.25" />
      <path d="M2.5 16.5c.6-3 2.8-4.75 5.5-4.75 1.35 0 2.55.43 3.5 1.2" />
      <path d="M15.5 11.5v5M13 14h5" />
    </svg>
  );
}

const headerPill = "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-sm font-medium transition duration-200 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25";

function PublicChrome({ user, onSignIn, onRegister, children }: { user: User | null; onSignIn: () => void; onRegister?: () => void; children: ReactNode }) {
  const t = useTranslations("templates");
  if (user) return <>{children}</>;
  return (
    <div className="flex min-h-screen flex-col bg-[var(--canvas)] text-[var(--ink)]">
      <header className="sticky top-0 z-30 border-b border-[var(--edge)] bg-[var(--canvas)]/92 backdrop-blur-xl">
        <div className="flex h-16 items-center justify-between px-4 sm:h-[76px] sm:px-6 lg:px-20">
          <Brand />
          <div className="flex items-center gap-2">
            <SettingsMenu />
            <StateButton type="button" className={`${headerPill} border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--hover)]`} onClick={onSignIn}>{t("signIn")}</StateButton>
            {onRegister ? (
              <StateButton type="button" aria-label={t("createAccount")} className={`${headerPill} bg-[var(--main)] px-3 text-white shadow-[var(--elevate-1)] hover:opacity-90 sm:px-4`} onClick={onRegister}>
                <UserPlusIcon />
                <span className="hidden sm:inline">{t("createAccount")}</span>
              </StateButton>
            ) : null}
          </div>
        </div>
      </header>
      <div className="flex-1">{children}</div>
    </div>
  );
}

export function TemplatesScreen({
  user,
  onOpen,
  onBack,
  backLabel,
  onSignIn,
  onRegister,
  onEmpty,
}: {
  user: User | null;
  onOpen: (challengeId: Id) => void;
  onBack: () => void;
  /** What the button says — the parent screen's name; falls back to plain "Back". */
  backLabel?: string;
  onSignIn: () => void;
  onRegister?: () => void;
  /** Signed out and nothing published — the front door has nothing to show, so the caller sends them to sign in. */
  onEmpty?: () => void;
}) {
  const t = useTranslations("templates");

  const body = (
    <main className="px-4 py-8 pb-24 sm:px-6 sm:py-12 lg:px-20">
      {user ? (
        <>
          <BackButton onClick={onBack} label={backLabel ?? t("back")} className="mb-6" />
          <PageHeading title={t("title")} />
        </>
      ) : (
        // Signed out, this is goa's front door: say what it is, then show real results; Sign in waits in the header.
        <header className="mb-10 max-w-3xl">
          <h1 className="text-3xl font-medium leading-[1.02] tracking-[-0.05em] sm:text-4xl">{t("frontTitle")}</h1>
          <p className="mt-4 text-base leading-7 text-[var(--muted)]">{t("frontLede")}</p>
        </header>
      )}

      <PublishedTemplates onOpen={onOpen} onEmpty={onEmpty} />
    </main>
  );

  return <PublicChrome user={user} onSignIn={onSignIn} onRegister={onRegister}>{body}</PublicChrome>;
}

export function TemplateDetailScreen({
  user,
  challengeId,
  groups,
  onBack,
  backLabel,
  onSignIn,
  onRegister,
  onDuplicated,
  onUnpublished,
  csrfToken,
  autoCopy = false,
}: {
  user: User | null;
  challengeId: Id;
  groups: GroupSummary[];
  onBack: () => void;
  /** What the button says — the parent screen's name; falls back to plain "Back". */
  backLabel?: string;
  onSignIn: () => void;
  onRegister?: () => void;
  onDuplicated: (result: { challengeId: Id }) => void;
  onUnpublished?: () => void | Promise<void>;
  csrfToken: string;
  autoCopy?: boolean;
}) {
  const t = useTranslations("templates");
  const tm = useTranslations("managementUX");
  const f = useGoaFormat();
  const canPublish = Boolean(user?.platformAdmin);
  const [detail, setDetail] = useState<ChallengeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCopy, setShowCopy] = useState(Boolean(autoCopy && user));
  const [busy, setBusy] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [showManage, setShowManage] = useState(false);
  const [managementBusy, setManagementBusy] = useState(false);
  const [managementError, setManagementError] = useState<string | null>(null);

  const manageable = groups.filter((group) => group.role === "owner" || group.role === "admin");

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<ChallengeDetail>(API_PATHS.template(challengeId), { signal: controller.signal })
      .then(setDetail)
      .catch((cause: unknown) => {
        if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(f.error(cause));
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [challengeId]);

  // The copy dialog: what comes along (the structure, never the items), then where it lands (a group you run, or just you).
  const [where, setWhere] = useState<"personal" | "existing">("personal");
  const [targetId, setTargetId] = useState<Id>(manageable[0]?.id ?? "");
  // Where the copy's items go: always asked, among the destination's libraries (read only while the dialog is open).
  const source = detail?.templateLibrary ?? null;
  const scope: CatalogScope | null = !source || !user || !showCopy ? null : where === "personal" ? "personal" : targetId ? { groupId: targetId } : null;
  const libraries = useCatalogLibraries(scope);
  const scopeKey = JSON.stringify(scope);
  const [picked, setPicked] = useState<{ scope: string; pick: LibraryPick } | null>(null);
  const library = picked?.scope === scopeKey ? picked.pick : null;
  const ready = (where === "personal" || Boolean(targetId)) && (!source || Boolean(library));

  async function duplicate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setCopyError(null);
    try {
      const targetGroupId = where === "existing" ? targetId : null;
      if (where === "existing" && !targetGroupId) throw new Error(t("errPickGroup"));
      const result = await apiRequest<{ challengeId: Id }>(API_PATHS.templateDuplicate(challengeId), {
        method: "POST",
        // "Just me": the server puts it in your own space (no group, no invites).
        body: { ...(where === "personal" ? { target: "personal" } : { targetGroupId }), ...(library ? { library } : {}) },
        csrfToken,
      });
      onDuplicated(result);
    } catch (cause) {
      setCopyError(f.error(cause));
    } finally {
      setBusy(false);
    }
  }

  async function manage(action: "feature" | "unpublish") {
    if (!canPublish || !detail || managementBusy) return;
    setManagementBusy(true);
    setManagementError(null);
    try {
      if (action === "unpublish") {
        await apiRequest(API_PATHS.challengeTemplate(challengeId), { method: "DELETE", csrfToken });
        await (onUnpublished ?? onBack)();
        setShowManage(false);
      } else {
        const { featured } = await apiRequest<{ featured: boolean }>(API_PATHS.challengeTemplateFeatured(challengeId), {
          method: "POST",
          body: { featured: !detail.templateFeatured },
          csrfToken,
        });
        setDetail((current) => current && { ...current, templateFeatured: featured });
      }
    } catch (cause) {
      setManagementError(f.error(cause));
    } finally {
      setManagementBusy(false);
    }
  }

  const duplicateButton = (
    <StateButton type="button" className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[var(--spotlight-ink)] px-4 text-sm font-medium transition hover:opacity-90" onClick={() => (user ? setShowCopy(true) : onSignIn())}>
      <span className="inline-flex items-center gap-2 text-[var(--spotlight)]">
        <svg viewBox="0 0 20 20" className="size-4 flex-none" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="7" y="7" width="9" height="9" rx="2" /><path d="M13 4H6a2 2 0 0 0-2 2v7" strokeLinecap="round" /></svg>
        {user ? t("duplicateCta") : t("signInToDuplicate")}
      </span>
    </StateButton>
  );
  const manageButton = canPublish ? (
    <StateButton
      type="button"
      aria-label={t("manage")}
      title={t("manage")}
      className="ml-auto inline-flex min-h-11 w-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full border border-white/35 text-sm text-[var(--spotlight-ink)] transition hover:border-white/60 hover:bg-white/5 sm:w-auto sm:px-4"
      onClick={() => { setManagementError(null); setShowManage(true); }}
    >
      <SlidersIcon className="size-4 flex-none" />
      <span className="hidden sm:inline">{t("manage")}</span>
    </StateButton>
  ) : undefined;

  const body = error ? (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
      <BackButton onClick={onBack} label={backLabel ?? t("allTemplates")} className="mb-6" />
      <StatusMessage error={error} />
    </main>
  ) : !detail ? (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
      <BackButton onClick={onBack} label={backLabel ?? t("allTemplates")} className="mb-6" />
      <p className="text-sm text-[var(--muted)]" role="status">{t("detailLoading")}</p>
    </main>
  ) : (
    <>
      <ParticipantChallengeScreen
        preview
        user={user}
        challenge={detail}
        entries={[]}
        tab="results"
        onTab={() => undefined}
        onBack={onBack}
        backLabel={backLabel}
        previewActions={duplicateButton}
        previewEndActions={manageButton}
      />
      {canPublish && showManage ? (
        <Dialog title={t("manageTitle")} onClose={() => setShowManage(false)} busy={managementBusy}>
          <p className="mb-4 text-sm leading-5 text-[var(--muted)]">{t("manageDescription")}</p>
          <ModalActions>
            <Button variant="secondary" disabled={managementBusy} onClick={() => void manage("feature")} className="whitespace-nowrap max-[374px]:px-2">
              <CirclePinIcon filled={Boolean(detail.templateFeatured)} className="hidden size-4 flex-none min-[375px]:block" />
              {detail.templateFeatured ? t("unfeature") : t("feature")}
            </Button>
            <Button variant="danger" disabled={managementBusy} onClick={() => void manage("unpublish")} className="whitespace-nowrap max-[374px]:px-2">
              <CircleMinusIcon className="hidden size-4 flex-none min-[375px]:block" />
              {t("unpublish")}
            </Button>
          </ModalActions>
          <StatusMessage error={managementError} />
        </Dialog>
      ) : null}
      {user && showCopy ? (
        <Dialog title={t("duplicateAria")} onClose={() => setShowCopy(false)} busy={busy}>
          <form className="space-y-6" onSubmit={duplicate}>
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
                  ...(manageable.length ? [{ value: "existing" as const, label: t("whereExisting"), hint: t("whereExistingHint") }] : []),
                ]}
              />
              {where === "existing" ? (
                <Select className="mt-3" value={targetId} onChange={setTargetId} ariaLabel={t("whereExisting")} disabled={busy}
                  options={manageable.map((group) => ({ value: group.id, label: group.kind === "personal" ? tm("personal") : group.name }))} />
              ) : null}
            </div>
            {source && scope ? (
              <LibraryChoiceField origin={source} libraries={libraries.data} value={library} onChange={(pick) => setPicked({ scope: scopeKey, pick })} />
            ) : null}
            <StatusMessage error={copyError ?? libraries.error} />
            <ModalActions className="border-t border-[var(--line)] pt-4">
              <Button type="submit" disabled={busy || !ready}>{busy ? t("duplicating") : t("duplicateSubmit")}</Button>
            </ModalActions>
          </form>
        </Dialog>
      ) : null}
    </>
  );

  return <PublicChrome user={user} onSignIn={onSignIn} onRegister={onRegister}>{body}</PublicChrome>;
}
