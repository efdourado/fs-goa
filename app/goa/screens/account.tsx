"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";

import { Dialog, ModalActions } from "../dialog";
import { API_PATHS, apiRequest } from "../api";
import { useGoaFormat } from "../format";
import { NewPasswordFields } from "../new-password-fields";
import type { ChallengeSummary, User } from "../types";
import { StateButton } from "../state-button";
import { ProviderMark } from "./auth";
import { AvatarMark, BackButton, Button, cx, Field, inputClass, PageHeading, RowChevron, StatusMessage, Toggle } from "../ui";

/** Why connecting Google came back undone (`?link_error=`), as the server names it. */
const LINK_ERRORS = ["provider_unavailable", "oauth_failed", "expired", "identity_taken", "already_linked"] as const;

/** A field that can only be read: filled in and flat, so it doesn't look like it takes the cursor. */
const readOnlyClass = "flex min-h-11 w-full items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--wash)] px-3.5 py-2.5 text-sm text-[var(--muted)] outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25";
const fieldNote = "text-xs leading-5 text-[var(--muted)]";

interface DeletionPreview {
  ownedGroups: Array<{ name: string; members: number; willTransfer: boolean }>;
  memberships: number;
  publishedChallenges: number;
}

/** One thing to do with the account: the whole row is the button, and what it does opens in a dialog. */
function AccountRow({ title, hint, danger = false, onClick }: { title: string; hint: string; danger?: boolean; onClick: () => void }) {
  return (
    <StateButton type="button" aria-haspopup="dialog" onClick={onClick} className="group flex w-full cursor-pointer items-center gap-4 py-4 text-left focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25">
      <span className="min-w-0 transition-opacity group-hover:opacity-70">
        <span className={cx("block text-[15px]", danger && "text-[var(--danger)]")}>{title}</span>
        <span className="mt-0.5 block text-xs leading-5 text-[var(--muted)]">{hint}</span>
      </span>
      <RowChevron />
    </StateButton>
  );
}

export function AccountScreen({
  user,
  challenges,
  onBack,
  backLabel,
  onSaveProfile,
  onConnectGoogle,
  googleLink = null,
  onGoogleLinkSeen,
  onChangePassword,
  onSetNameConsent,
  onDeactivate,
  onDeletePermanently,
}: {
  user: User;
  challenges: ChallengeSummary[];
  onBack: () => void;
  /** What the button says — the parent screen's name; falls back to plain "Back". */
  backLabel?: string;
  onSaveProfile: (payload: { name: string; email?: string }) => Promise<void>;
  /** Leaves for Google and comes back here; absent when the server doesn't offer it. */
  onConnectGoogle?: () => Promise<void>;
  /** The outcome of that trip, once: `error` is null when it worked. */
  googleLink?: { error: string | null } | null;
  onGoogleLinkSeen?: () => void;
  onChangePassword: (payload: { currentPassword: string; newPassword: string }) => Promise<void>;
  onSetNameConsent: (challengeId: string, consent: boolean) => Promise<void>;
  onDeactivate: () => Promise<void>;
  onDeletePermanently: (password: string) => Promise<void>;
}) {
  const t = useTranslations("account");
  const tc = useTranslations("common");
  const f = useGoaFormat();
  const [name, setName] = useState(user.name);
  const [showProfile, setShowProfile] = useState(false);
  const [email, setEmail] = useState("");
  const emailAdded = !user.email && email.trim() !== "";
  const profileChanged = name.trim() !== user.name || emailAdded;
  const canSaveProfile = profileChanged && name.trim() !== "";
  const [connecting, setConnecting] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ error?: string; success?: string }>({});

  // An account born from Google / Apple has no password yet: it sets one, and confirms deletion with its username.
  const hasPassword = user.hasPassword !== false;
  const [showPassword, setShowPassword] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ error?: string; success?: string }>({});

  const consentChallenges = challenges.filter(
    (challenge) => challenge.isParticipant && challenge.scope !== "personal",
  );
  const [consentError, setConsentError] = useState<string | null>(null);
  const [consentBusy, setConsentBusy] = useState<string | null>(null);
  const [consentState, setConsentState] = useState<Record<string, boolean>>({});
  const consentValue = (challenge: ChallengeSummary) =>
    consentState[challenge.id] ?? challenge.viewerNameConsent ?? false;

  async function toggleConsent(challenge: ChallengeSummary, next: boolean) {
    setConsentBusy(challenge.id);
    setConsentError(null);
    try {
      await onSetNameConsent(challenge.id, next);
      setConsentState((current) => ({ ...current, [challenge.id]: next }));
    } catch (cause) {
      setConsentError(f.error(cause));
    } finally {
      setConsentBusy(null);
    }
  }

  const [showDeactivate, setShowDeactivate] = useState(false);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [showDelete, setShowDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);

  useEffect(() => {
    if (!showDelete) return;
    const controller = new AbortController();
    apiRequest<DeletionPreview>(API_PATHS.accountDeletionPreview, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) { setPreview(data); setPreviewError(null); } })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        // Deletion must not proceed blind: if we can't show the consequences,
        // the confirm button stays disabled until this succeeds.
        setPreview(null);
        setPreviewError(f.error(cause));
      });
    return () => controller.abort();
  }, [showDelete, previewNonce, f]);

  // Always open on a blank slate — a stale preview from a previous open must
  // never gate (or worse, un-gate) the confirm button.
  function openDelete() {
    setPreview(null);
    setPreviewError(null);
    setDeletePassword("");
    setDeleteError(null);
    setShowDelete(true);
  }
  function closeDelete() {
    setShowDelete(false);
    setDeletePassword("");
  }
  function retryPreview() {
    setPreview(null);
    setPreviewError(null);
    setPreviewNonce((n) => n + 1);
  }

  async function deactivate() {
    setDeactivateBusy(true);
    setDeleteError(null);
    try {
      await onDeactivate();
    } catch (cause) {
      setDeleteError(f.error(cause));
      setDeactivateBusy(false);
    }
  }

  async function deletePermanently() {
    if (!preview || deleteBusy || !deletePassword) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await onDeletePermanently(deletePassword);
    } catch (cause) {
      setDeleteError(f.error(cause));
      setDeleteBusy(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSaveProfile) return;
    setProfileBusy(true);
    setProfileMsg({});
    try {
      await onSaveProfile({ name: name.trim(), ...(emailAdded ? { email: email.trim() } : {}) });
      setProfileMsg({ success: t("profileSaved") });
      setShowProfile(false);
    } catch (cause) {
      setProfileMsg({ error: f.error(cause) });
    } finally {
      setProfileBusy(false);
    }
  }

  function openProfile() {
    setName(user.name);
    setEmail("");
    setProfileMsg({});
    setShowProfile(true);
  }

  async function connectGoogle() {
    if (!onConnectGoogle) return;
    setConnecting(true);
    setProfileMsg({});
    try {
      await onConnectGoogle();
    } catch (cause) {
      setProfileMsg({ error: f.error(cause) });
      setConnecting(false);
    }
  }

  // Back from Google's page without choosing: the browser restores this page as it was left.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => { if (event.persisted) setConnecting(false); };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  // Back from Google with an answer: the same window, now saying how it went.
  useEffect(() => {
    if (!googleLink) return;
    void Promise.resolve().then(() => {
      const { error } = googleLink;
      const known = (LINK_ERRORS as readonly string[]).includes(error ?? "") ? error as typeof LINK_ERRORS[number] : "oauth_failed";
      setName(user.name);
      setProfileMsg(error === null ? { success: t("google.done") } : error === "cancelled" ? {} : { error: t(`google.errors.${known}`) });
      setShowProfile(true);
      onGoogleLinkSeen?.();
    });
  }, [googleLink, onGoogleLinkSeen, t, user.name]);

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("password") ?? "");
    if (newPassword !== String(form.get("confirmation") ?? "")) {
      setPwMsg({ error: t("passwordsDontMatch") });
      return;
    }
    setPwBusy(true);
    setPwMsg({});
    try {
      await onChangePassword({ currentPassword: String(form.get("currentPassword") ?? ""), newPassword });
      setPwMsg({ success: t("passwordChanged") });
      setShowPassword(false);
    } catch (cause) {
      setPwMsg({ error: f.error(cause) });
    } finally {
      setPwBusy(false);
    }
  }


  return (
    <main className="mx-auto max-w-2xl px-4 py-8 pb-24 sm:px-6 sm:py-10">
      <BackButton onClick={onBack} label={backLabel ?? t("back")} className="mb-6" />
      <PageHeading title={t("title")} description={t("subtitle")} />

      {/* Who you are, in a box that is itself the button: it opens what can be changed. */}
      <StateButton type="button" aria-haspopup="dialog" onClick={openProfile} className="flex w-full cursor-pointer items-center gap-4 rounded-2xl border border-[var(--line)] p-4 text-left transition hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25">
        <span className="grid h-12 w-12 flex-none place-items-center overflow-hidden rounded-full bg-[var(--main-line)]" aria-hidden="true"><AvatarMark /></span>
        <span className="min-w-0">
          <strong className="block truncate text-[15px] font-medium">{user.name}</strong>
          <span className="mt-0.5 block truncate text-xs leading-5 text-[var(--muted)]">@{user.username}{user.email ? ` · ${user.email}` : ""}</span>
        </span>
        <span className="sr-only">{t("editProfile")}</span>
      </StateButton>
      <StatusMessage error={profileMsg.error} success={profileMsg.success} />
      {showProfile ? (
        <Dialog title={t("editProfile")} busy={profileBusy || connecting} onClose={() => setShowProfile(false)} stickyActions>
          <form className="space-y-5" onSubmit={saveProfile}>
            <Field label={t("nameLabel")}><input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} disabled={profileBusy || connecting} required maxLength={80} /></Field>
            <Field label={t("emailLabel")}>
              {user.email
                ? <input className={readOnlyClass} value={user.email} readOnly />
                : <input className={inputClass} type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} disabled={profileBusy || connecting} maxLength={254} spellCheck={false} autoCapitalize="none" />}
              <span className={fieldNote}>{user.email ? t("emailLocked") : t("emailOnce")}</span>
            </Field>
            {user.google || (user.google === null && onConnectGoogle) ? (
              <Field plain label="Google">
                {user.google ? (
                  <p className={readOnlyClass}><ProviderMark provider="google" /><span className="min-w-0 truncate">{user.google.email ?? t("google.connected")}</span></p>
                ) : (
                  <Button variant="secondary" className="w-full gap-3 !rounded-xl !min-h-11" disabled={profileBusy || connecting || profileChanged} onClick={() => void connectGoogle()}>
                    <ProviderMark provider="google" />{connecting ? t("google.leaving") : t("google.connect")}
                  </Button>
                )}
                <span className={fieldNote}>{user.google ? t("google.connectedHint") : profileChanged ? t("google.saveFirst") : t("google.connectHint")}</span>
              </Field>
            ) : null}
            <ModalActions className="border-t border-[var(--line)] pt-4" sticky>
              <Button variant="secondary" disabled={profileBusy || connecting} onClick={() => setShowProfile(false)}>{tc("cancel")}</Button>
              <Button type="submit" disabled={profileBusy || connecting || !canSaveProfile}>{profileBusy ? tc("saving") : tc("save")}</Button>
            </ModalActions>
          </form>
        </Dialog>
      ) : null}

      <section className="mt-8">
        <div className="divide-y divide-[var(--line)] border-y border-[var(--line)]">
          <AccountRow title={t("passwordTitle")} hint={hasPassword ? t("passwordSubtitle") : t("setPasswordSubtitle")} onClick={() => { setPwMsg({}); setShowPassword(true); }} />
          <AccountRow title={t("deactivateTitle")} hint={t("deactivateBody")} onClick={() => { setDeleteError(null); setShowDeactivate(true); }} />
          <AccountRow danger title={t("deletePermanentTitle")} hint={t("deletePermanentBody")} onClick={openDelete} />
        </div>

        <StatusMessage error={pwMsg.error} success={pwMsg.success} />
        {showPassword ? (
          <Dialog title={hasPassword ? t("changePassword") : t("setPassword")} narrow busy={pwBusy} onClose={() => setShowPassword(false)}>
            <form onSubmit={changePassword}>
              <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
              <NewPasswordFields current={hasPassword} disabled={pwBusy} />
              <Button type="submit" className="mt-6 w-full" disabled={pwBusy}>{pwBusy ? t("changingPassword") : hasPassword ? t("changePassword") : t("setPassword")}</Button>
            </form>
          </Dialog>
        ) : null}

        {showDelete ? (
          <Dialog title={t("deleteDialogTitle")} busy={deleteBusy} onClose={closeDelete}>
            <div className="space-y-4">
              <p className="text-sm leading-6">{t("deletePermanentBody")}</p>
              {preview ? (
                <ul className="space-y-1 rounded-xl bg-[var(--wash)] p-4 text-sm text-[var(--muted)]">
                  {preview.ownedGroups.map((group) => (
                    <li key={group.name}>
                      {group.willTransfer ? t("consequenceTransfer", { name: group.name }) : t("consequencePurgeGroup", { name: group.name })}
                    </li>
                  ))}
                  <li>{t("consequencePersonal")}</li>
                  {preview.publishedChallenges > 0 ? <li>{t("consequencePublications", { count: preview.publishedChallenges })}</li> : null}
                  <li>{t("consequenceContributions")}</li>
                </ul>
              ) : previewError ? (
                <div className="space-y-2 text-sm">
                  <StatusMessage error={t("consequencesFailed")} />
                  <Button variant="secondary" onClick={retryPreview}>{tc("retry")}</Button>
                </div>
              ) : (
                <p className="text-sm text-[var(--muted)]" role="status">{t("consequencesLoading")}</p>
              )}
              <Field label={hasPassword ? t("deletePasswordLabel") : t("deleteUsernameLabel", { username: user.username })}>
                {hasPassword
                  ? <input className={inputClass} type="password" autoComplete="current-password" value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} />
                  : <input className={inputClass} autoComplete="off" spellCheck={false} value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} />}
              </Field>
              <StatusMessage error={deleteError} />
              <ModalActions className="border-t border-[var(--line)] pt-4">
                <Button variant="danger" disabled={deleteBusy || deletePassword.length === 0 || !preview} onClick={() => void deletePermanently()}>
                  {deleteBusy ? t("deleting") : tc("delete")}
                </Button>
              </ModalActions>
            </div>
          </Dialog>
        ) : null}

        {showDeactivate ? (
          <Dialog title={t("deactivateTitle")} busy={deactivateBusy} onClose={() => setShowDeactivate(false)}>
            <p className="text-sm leading-6">{t("deactivateConfirm")}</p>
            <StatusMessage error={deleteError} />
            <ModalActions className="mt-6 border-t border-[var(--line)] pt-4">
              <Button disabled={deactivateBusy} onClick={() => void deactivate()}>{deactivateBusy ? tc("saving") : t("deactivate")}</Button>
            </ModalActions>
          </Dialog>
        ) : null}
      </section>

      <section className="mt-9">
        <h2 className="text-sm font-semibold">{t("nameConsentTitle")}</h2>
        <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{t("nameConsentBody")}</p>
        <StatusMessage error={consentError} />
        {consentChallenges.length ? (
          <ul className="mt-4 space-y-2">
            {consentChallenges.map((challenge) => (
              <li className="flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] px-4 py-3" key={challenge.id}>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{challenge.title}</span>
                  <span className="text-xs text-[var(--muted)]">{t(`nameConsentStatus.${challenge.status}`)}</span>
                </span>
                <Toggle
                  checked={consentValue(challenge)}
                  disabled={consentBusy === challenge.id}
                  onChange={(next) => void toggleConsent(challenge, next)}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-[var(--muted)]">{t("nameConsentEmpty")}</p>
        )}
      </section>
    </main>
  );
}
