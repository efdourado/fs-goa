"use client";

import { StateButton } from "../state-button";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";

import { API_PATHS, ApiError, apiRequest } from "../api";
import { useGoaFormat } from "../format";
import type { InviteAcceptance, InvitePreview, User } from "../types";
import { BackButton, Brand, cx, StatusMessage } from "../ui";

/** Says where the link stands: a quiet line under the name, not a toast that goes away. */
function InviteNote({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mt-10 flex flex-col items-center gap-2" role="status">
      <p className="text-base font-medium text-[var(--ink)]">{title}</p>
      {hint ? <p className="max-w-sm text-balance text-sm leading-6 text-[var(--muted)]">{hint}</p> : null}
      {children ? <div className="mt-6">{children}</div> : null}
    </div>
  );
}

/** The one thing to do on these pages: a green pill that lifts a little on hover. */
const acceptButton = "inline-flex min-h-10 cursor-pointer items-center justify-center rounded-full bg-[var(--main)] px-10 text-[15px] font-medium text-white shadow-[0_10px_28px_-12px_var(--main)] transition hover:-translate-y-px hover:shadow-[0_14px_32px_-12px_var(--main)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25 disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:translate-y-0";

export function InviteScreen({
  token,
  user,
  onBack,
  backLabel,
  onNeedAuth,
  onAccepted,
  onOpenGroup,
  onOpenChallenge,
  onHome,
  csrfToken,
}: {
  token: string;
  user: User | null;
  onBack: () => void;
  /** What the button says — the parent screen's name; falls back to plain "Back". */
  backLabel?: string;
  onNeedAuth: () => void;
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
    if (!user) { onNeedAuth(); return; }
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
  const openGroup = preview ? <StateButton type="button" className={acceptButton} onClick={() => onOpenGroup(preview.groupId)}>{t("openGroup")}</StateButton> : null;

  function note(current: InvitePreview) {
    switch (current.status) {
      case "member":
        return <InviteNote title={t("alreadyMember")}>{openGroup}</InviteNote>;
      case "participant":
        return (
          <InviteNote title={t("alreadyParticipant")}>
            <StateButton type="button" className={acceptButton} onClick={() => onOpenChallenge(current.challengeId!)}>{t("openChallenge")}</StateButton>
          </InviteNote>
        );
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
      case "banned":
        return <InviteNote title={t("banned")} />;
      case "full":
        return <InviteNote title={t("full")} hint={t("fullHint")} />;
      default:
        return null;
    }
  }

  // Minimal on purpose: no card, no icon. The logo, who invited you, the group's name in the middle, and Accept.
  return (
    <main className="mx-auto flex min-h-[calc(100vh-76px)] max-w-xl flex-col items-center justify-center px-4 py-12 text-center sm:px-6">
      {loading ? <p className="text-sm text-[var(--muted)]" role="status">{t("verifying")}</p> : missing ? (
        <>
          <Brand />
          <h1 className="mt-10 text-balance text-3xl font-light leading-tight tracking-[-0.04em] text-[var(--ink)] sm:text-4xl">{t("notFoundTitle")}</h1>
          <p className="mt-4 max-w-sm text-balance text-sm leading-6 text-[var(--muted)]">{t("notFoundBody")}</p>
          <StateButton type="button" className={cx(acceptButton, "mt-10")} onClick={onHome}>{t("goHome")}</StateButton>
        </>
      ) : preview ? (
        <>
          <Brand />
          <p className="mt-10 text-base leading-7 text-[var(--muted)]">{lead}</p>
          <h1 className="mt-3 text-balance text-4xl font-light leading-tight tracking-[-0.04em] text-[var(--ink)] sm:text-5xl">{preview.challengeTitle ?? preview.groupName}</h1>
          {preview.challengeId ? <p className="mt-2 text-sm text-[var(--muted)]">{t("inGroup", { groupName: preview.groupName })}</p> : null}
          {preview.status && preview.status !== "valid" ? note(preview) : (
            <div className="mt-10 flex flex-col items-center gap-3">
              <StateButton type="button" className={acceptButton} disabled={busy} onClick={() => void accept()}>
                {busy ? t("accepting") : user ? t("accept") : t("signInToAccept")}
              </StateButton>
              {user ? <p className="text-xs text-[var(--muted)]">{t.rich("joiningAs", { name: user.name, b: strong })}</p> : null}
              {preview.expiresAt ? <p className="text-xs text-[var(--muted)]">{t("validUntil", { date: f.dateTime(preview.expiresAt) })}</p> : null}
            </div>
          )}
        </>
      ) : null}
      <StatusMessage error={error} />
      {missing ? null : <BackButton onClick={onBack} label={backLabel ?? t("back")} className="mt-8" />}
    </main>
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
  const challenge = invitation.challengeId && invitation.challengeTitle;
  // Signed in from the link while already a member: say so instead of "welcome in".
  const already = Boolean(invitation.alreadyMember);
  const b = (chunks: ReactNode) => <strong className="font-semibold text-[var(--ink)]">{chunks}</strong>;
  return (
    <main className="mx-auto flex min-h-[calc(100vh-76px)] max-w-xl flex-col items-center justify-center px-4 py-12 text-center sm:px-6">
      <h1 className="text-sm font-medium text-[var(--muted)]">{already ? t("alreadyTitle") : t("acceptedTitle")}</h1>
      <p className="mt-6 text-balance text-base leading-7 text-[var(--muted)]">
        {challenge
          ? t.rich(already ? "alreadyBodyChallenge" : "acceptedBodyChallenge", { groupName: invitation.groupName, challengeTitle: invitation.challengeTitle ?? "", b })
          : t.rich(already ? "alreadyBodyGroup" : "acceptedBodyGroup", { groupName: invitation.groupName, b })}
      </p>
      <StateButton type="button" className={cx(acceptButton, "mt-10")} onClick={onContinue}>{challenge ? t("openChallenge") : t("openGroup")}</StateButton>
    </main>
  );
}
