"use client";

import { StateButton } from "../state-button";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";

import { API_PATHS, ApiError, apiRequest } from "../api";
import { EntryPage, entryButtonClass, entryQuietButtonClass } from "../entry-page";
import { useGoaFormat } from "../format";
import type { InviteAcceptance, InvitePreview, User } from "../types";
import { ArrowRightIcon, ChallengeStatusBadge, cx, StatusMessage } from "../ui";

/** Says where the link stands: a quiet line under the name, not a toast that goes away. */
function InviteNote({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mt-8 flex w-full flex-col items-center gap-2 text-center" role="status">
      <p className="text-base font-medium text-[var(--ink)]">{title}</p>
      {hint ? <p className="max-w-sm text-balance text-sm leading-6 text-[var(--muted)]">{hint}</p> : null}
      {children ? <div className="mt-5 w-full">{children}</div> : null}
    </div>
  );
}

/** Already inside: the button says so itself, and its arrow leads in. `opens` is the action, for a screen reader. */
function InsideButton({ opens, onClick, children }: { opens: string; onClick: () => void; children: ReactNode }) {
  return (
    <StateButton type="button" className={cx(entryButtonClass, "mt-6 gap-2.5")} onClick={onClick}>
      {children}
      <span className="sr-only">{opens}</span>
      <ArrowRightIcon />
    </StateButton>
  );
}

/**
 * What the link opens, on the same dark cover a challenge wears inside: its name, its own line and its few numbers. A link
 * that no longer works keeps only the name, faded.
 */
function InviteCover({ invite, faded = false }: { invite: InvitePreview; faded?: boolean }) {
  const t = useTranslations("invite");
  const f = useGoaFormat();
  const { about } = invite;
  const day: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  const facts = about ? [
    about.startsOn && about.endsOn ? t("period", { start: f.date(about.startsOn, day), end: f.date(about.endsOn, day) }) : null,
    about.items ? t("items", { count: about.items }) : null,
    about.challenges ? t("challenges", { count: about.challenges }) : null,
    about.people ? t("people", { count: about.people }) : null,
  ].filter((fact) => fact !== null) : [];
  return (
    <section className={cx("relative isolate w-full overflow-hidden rounded-[28px] bg-[var(--spotlight)] p-6 text-left text-[var(--spotlight-ink)] sm:p-8", faded && "opacity-55 saturate-50")}>
      <h1 className="flex text-[1.75rem] font-medium leading-[1.05] tracking-[-0.045em] sm:text-4xl">
        {invite.challengeId && !faded ? (
          <span className="relative w-0 flex-none">
            <span className="absolute -left-6 top-[0.52em] flex -translate-x-1/2 -translate-y-1/2 sm:-left-8">
              <ChallengeStatusBadge status="active" className="!h-4 !w-4 ring-0" />
            </span>
          </span>
        ) : null}
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{invite.challengeTitle ?? invite.groupName}</span>
      </h1>
      {invite.challengeId ? <p className="mt-2.5 text-sm text-white/65">{t("inGroup", { groupName: invite.groupName })}</p> : null}
      {about?.description ? <p className="mt-4 line-clamp-4 whitespace-pre-line text-sm leading-6 text-white/80">{about.description}</p> : null}
      {facts.length ? (
        <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-1.5 border-t border-white/15 pt-4 text-[13px] tabular-nums text-white/75">
          {facts.map((fact) => <li key={fact}>{fact}</li>)}
        </ul>
      ) : null}
      <span className="pointer-events-none absolute -right-24 -top-32 -z-10 h-72 w-72 rounded-full border border-white/10" aria-hidden="true" />
    </section>
  );
}

export function InviteScreen({
  token,
  user,
  onNeedAuth,
  onAccepted,
  onOpenGroup,
  onOpenChallenge,
  onHome,
  csrfToken,
}: {
  token: string;
  user: User | null;
  onNeedAuth: (mode: "login" | "register") => void;
  onAccepted: (invitation: InviteAcceptance) => Promise<void>;
  onOpenGroup: (groupId: string) => void;
  onOpenChallenge: (challengeId: string) => void;
  onHome: () => void;
  csrfToken: string;
}) {
  const t = useTranslations("invite");
  const f = useGoaFormat();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<InvitePreview | { invite: InvitePreview }>(API_PATHS.invite(token), { signal: controller.signal })
      .then((response) => setPreview("invite" in response ? response.invite : response))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        // A made-up address, a deleted group, or a link dead for over a month: all the same to the reader.
        if (cause instanceof ApiError && cause.status === 404) setMissing(true);
        else setError(f.error(cause));
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const invitation = await apiRequest<InviteAcceptance>(API_PATHS.invite(token), {
        method: "POST",
        body: {},
        csrfToken,
      });
      await onAccepted(invitation);
    } catch (cause) {
      setError(f.error(cause));
    } finally {
      setBusy(false);
    }
  }

  const strong = (chunks: ReactNode) => <strong className="font-semibold text-[var(--ink)]">{chunks}</strong>;
  const lead = preview
    ? preview.invitedBy
      ? t.rich(preview.challengeId ? "leadChallengeWithInviter" : "leadGroupWithInviter", { invitedBy: preview.invitedBy, b: strong })
      : t(preview.challengeId ? "leadChallenge" : "leadGroup")
    : null;
  const askForNew = preview?.invitedBy ? t.rich("askInviter", { invitedBy: preview.invitedBy, b: strong }) : t("askAnyone");
  const openGroup = preview ? <StateButton type="button" className={entryButtonClass} onClick={() => onOpenGroup(preview.groupId)}>{t("openGroup")}</StateButton> : null;

  function note(current: InvitePreview) {
    switch (current.status) {
      case "member":
        return <InsideButton opens={t("openGroup")} onClick={() => onOpenGroup(current.groupId)}>{t("alreadyIn")}</InsideButton>;
      case "participant":
        return <InsideButton opens={t("openChallenge")} onClick={() => onOpenChallenge(current.challengeId!)}>{t("alreadyIn")}</InsideButton>;
      case "expired":
        return <InviteNote title={current.expiresAt ? t("expiredOn", { date: f.dateTime(current.expiresAt) }) : t("expired")} hint={askForNew} />;
      case "revoked":
        return <InviteNote title={t("revoked")} hint={askForNew} />;
      case "exhausted":
        return <InviteNote title={t("exhausted")} hint={askForNew} />;
      case "closed":
        return current.member
          ? <InviteNote title={t("closed")}>{openGroup}</InviteNote>
          : <InviteNote title={t("closed")} hint={askForNew} />;
      case "full":
        return <InviteNote title={t("full")} hint={t("fullHint")} />;
      default:
        return null;
    }
  }

  const live = !preview?.status || preview.status === "valid" || preview.status === "member" || preview.status === "participant";

  // Who called, the thing itself as it looks inside, and one button.
  return (
    <EntryPage bare={!user} wide>
      {loading ? <p className="text-sm text-[var(--muted)]" role="status">{t("verifying")}</p> : missing ? (
        <div className="flex max-w-sm flex-col items-center text-center">
          <h1 className="text-balance text-3xl font-light leading-tight tracking-[-0.04em] text-[var(--ink)] sm:text-4xl">{t("notFoundTitle")}</h1>
          <p className="mt-4 text-balance text-sm leading-6 text-[var(--muted)]">{t("notFoundBody")}</p>
          <StateButton type="button" className={cx(entryButtonClass, "mt-10")} onClick={onHome}>{t("goHome")}</StateButton>
        </div>
      ) : preview ? (
        <>
          <p className="mb-5 text-balance text-center text-base leading-7 text-[var(--muted)]">{lead}</p>
          <InviteCover invite={preview} faded={!live} />
          {preview.status && preview.status !== "valid" ? note(preview) : (
            <div className="mt-6 flex w-full flex-col items-center gap-1.5">
              {user ? (
                <StateButton type="button" className={entryButtonClass} disabled={busy} onClick={() => void accept()}>
                  {busy ? t("accepting") : t("accept")}
                </StateButton>
              ) : (
                <>
                  {/* Most people a link reaches are new here, so making the account comes first. */}
                  <StateButton type="button" className={entryButtonClass} onClick={() => onNeedAuth("register")}>{t("createToAccept")}</StateButton>
                  <StateButton type="button" className={entryQuietButtonClass} onClick={() => onNeedAuth("login")}>{t("haveAccount")}</StateButton>
                </>
              )}
              <p className="mt-2 text-center text-xs leading-5 text-[var(--muted)]">
                {user ? t.rich("joiningAs", { name: user.name, b: strong }) : null}
                {user && preview.expiresAt ? <span className="mx-1.5 opacity-60" aria-hidden="true">·</span> : null}
                {preview.expiresAt ? t("validUntil", { date: f.dateTime(preview.expiresAt) }) : null}
              </p>
            </div>
          )}
        </>
      ) : null}
      <StatusMessage error={error} />
    </EntryPage>
  );
}

export function InviteAcceptedScreen({
  invitation,
  onContinue,
}: {
  invitation: InviteAcceptance;
  onContinue: () => void;
}) {
  const t = useTranslations("invite");
  return (
    <EntryPage wide>
      <InviteCover invite={invitation} />
      {/* Signed in from the link while already a member: say so instead of "you're in". */}
      <InsideButton opens={t(invitation.challengeId ? "openChallenge" : "openGroup")} onClick={onContinue}>{t(invitation.alreadyMember ? "alreadyIn" : "joined")}</InsideButton>
    </EntryPage>
  );
}
