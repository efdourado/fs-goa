"use client";

import { StateButton } from "../state-button";

import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";

import { useGoaFormat } from "../format";
import { API_PATHS } from "../api";
import type { AuthProvider } from "../types";
import { Dialog } from "../dialog";
import { ArrowRightIcon, Button, inputClass, labelClass, StatusMessage } from "../ui";

type Mode = "login" | "register";

/** Why a Google / Apple sign-in came back without signing in (`?auth_error=`), as the server names it. */
const OAUTH_ERRORS = ["cancelled", "provider_unavailable", "oauth_failed", "account_disabled", "expired", "email_linked_elsewhere"] as const;

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-[18px] w-[18px] flex-none" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg viewBox="0 0 384 512" className="-mt-0.5 h-[18px] w-[18px] flex-none" fill="currentColor" aria-hidden="true">
      <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
    </svg>
  );
}

function Spinner() {
  return <span className="h-4 w-4 flex-none animate-spin rounded-full border-2 border-current border-r-transparent opacity-70 motion-reduce:animate-none" aria-hidden="true" />;
}

export function ProviderMark({ provider }: { provider: AuthProvider }) {
  return provider === "google" ? <GoogleMark /> : <AppleMark />;
}

const providerButtonBase =
  "flex min-h-12 w-full cursor-pointer items-center justify-center gap-3 rounded-xl border px-4 text-[15px] font-medium tracking-[-0.01em] transition duration-200 ease-[cubic-bezier(0.22,0.61,0.36,1)] hover:-translate-y-px hover:shadow-[var(--elevate-card)] active:translate-y-0 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25 motion-reduce:transition-none motion-reduce:hover:translate-y-0";
// Apple keeps its own black (white in dark mode). Google sits on Goa's paper with a faint line, softer than pure
// white or near-black, so the two read as a pair without either shouting.
const providerTone: Record<AuthProvider, string> = {
  google: "border-[var(--line)]/70 bg-[var(--paper)] text-[var(--ink)] shadow-[0_1px_2px_rgb(0_0_0/4%)] hover:border-[var(--line)]",
  apple: "border-transparent bg-[var(--apple-bg)] text-[var(--apple-ink)] shadow-[var(--elevate-1)] hover:opacity-90",
};

/** "Continue with Google / Apple": a full page trip to the provider and back. */
function ProviderButtons({ providers, returnTo, disabled }: { providers: AuthProvider[]; returnTo: string; disabled: boolean }) {
  const t = useTranslations("auth.providers");
  const [leaving, setLeaving] = useState<AuthProvider | null>(null);
  // Back from the provider's page without signing in: the browser restores this page as it was left.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => { if (event.persisted) setLeaving(null); };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  return (
    <div className="space-y-3">
      {providers.map((provider) => (
        <a
          key={provider}
          href={API_PATHS.auth.oauthStart(provider, returnTo)}
          className={`${providerButtonBase} ${providerTone[provider]} ${disabled || leaving !== null ? "pointer-events-none opacity-70" : ""}`}
          aria-disabled={disabled || leaving !== null}
          onClick={() => setLeaving(provider)}
        >
          {leaving === provider ? <Spinner /> : <ProviderMark provider={provider} />}
          <span>{leaving === provider ? t("leaving", { provider: t(provider) }) : t("continueWith", { provider: t(provider) })}</span>
        </a>
      ))}
    </div>
  );
}

function OrDivider() {
  const t = useTranslations("auth");
  return (
    <div className="my-6 flex items-center gap-3 text-xs text-[var(--muted)]" role="separator">
      <span className="h-px flex-1 bg-[var(--line)]" aria-hidden="true" />
      <span>{t("or")}</span>
      <span className="h-px flex-1 bg-[var(--line)]" aria-hidden="true" />
    </div>
  );
}

// Mirror of `PASSWORD_MIN_LENGTH` in lib/security — the server rejects anything
// shorter, so the form must not accept it either.
const PASSWORD_MIN_LENGTH = 10;

/** Sign in / create account: one small modal over whatever page the person was on. */
export function AuthDialog({
  initialMode,
  initialError,
  providers = [],
  returnTo = "/",
  invitePending,
  onAuthenticated,
  onClose,
  onShowInvite,
  onShowTemplates,
}: {
  initialMode: Mode;
  /** An `?auth_error=` code a Google / Apple trip came back with. */
  initialError?: string | null;
  providers?: AuthProvider[];
  /** Where a Google / Apple sign-in lands afterwards. */
  returnTo?: string;
  invitePending: boolean;
  onAuthenticated: (mode: Mode, payload: Record<string, string>) => Promise<void>;
  onClose: () => void;
  onShowInvite?: () => void;
  onShowTemplates?: () => void;
}) {
  const t = useTranslations("auth");
  const f = useGoaFormat();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    if (!initialError || initialError === "cancelled") return null;
    const known = (OAUTH_ERRORS as readonly string[]).includes(initialError) ? initialError : "oauth_failed";
    return t(`oauthErrors.${known}`);
  });

  function goTo(next: Mode) {
    setMode(next);
    setError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);

    const password = String(form.get("password") ?? "");
    if (mode === "register" && password !== String(form.get("passwordConfirmation") ?? "")) {
      setError(t("passwordsDontMatch"));
      return;
    }
    setBusy(true);
    try {
      await onAuthenticated(mode, {
        name: String(form.get("name") ?? ""),
        username: String(form.get("username") ?? ""),
        email: String(form.get("email") ?? "").trim(),
        password,
      });
    } catch (cause) {
      setError(f.error(cause));
      setBusy(false);
    }
  }

  return (
    <Dialog title={t(`${mode}.heading`)} onClose={onClose} busy={busy} narrow>
      {invitePending ? (
        <StateButton className="mb-4 w-full rounded-xl border border-[var(--main-line)] bg-[var(--main-soft)] px-4 py-3 text-left text-sm text-[var(--main-strong)]" type="button" onClick={onShowInvite}>
          <strong>{t("invitePendingTitle")}</strong>{t("invitePendingBody")}
        </StateButton>
      ) : null}
      <p className="text-sm leading-6 text-[var(--muted)]">{t(`${mode}.subheading`)}</p>
      {mode === "register" ? <p className="mt-3 rounded-xl bg-[var(--wash)] px-4 py-3 text-xs leading-5 text-[var(--muted)]">{t("reassure")}</p> : null}

      {providers.length ? (
        <div className="mt-5">
          <ProviderButtons providers={providers} returnTo={returnTo} disabled={busy} />
          <OrDivider />
        </div>
      ) : null}

      <form className={providers.length ? "space-y-4" : "mt-5 space-y-4"} onSubmit={submit}>
        {mode === "register" ? (
          <label>
            <span className={labelClass}>{t("register.nameLabel")}</span>
            <input className={inputClass} name="name" autoComplete="name" required maxLength={100} disabled={busy} />
          </label>
        ) : null}

        <label>
          <span className={labelClass}>{mode === "login" ? t("login.usernameLabel") : t("register.usernameLabel")}</span>
          <input className={inputClass} name="username" autoComplete="username" required minLength={3} maxLength={254} disabled={busy} spellCheck={false} />
          {mode === "register" ? <span className="mt-1 mb-3 block text-xs text-[var(--muted)]">{t("register.usernameHint")}</span> : null}
        </label>

        {mode === "register" ? (
          <label>
            <span className={labelClass}>{t("register.emailLabel")}</span>
            <input className={inputClass} name="email" type="email" autoComplete="email" maxLength={254} disabled={busy} spellCheck={false} />
            <span className="mt-1 mb-3 block text-xs text-[var(--muted)]">{t("register.emailHint")}</span>
          </label>
        ) : null}

        <label>
          <span className={labelClass}>{t("passwordLabel")}</span>
          <input className={inputClass} name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={mode === "login" ? undefined : PASSWORD_MIN_LENGTH} disabled={busy} />
        </label>
        {mode === "register" ? (
          <label>
            <span className={labelClass}>{t("register.passwordConfirmLabel")}</span>
            <input className={inputClass} name="passwordConfirmation" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} disabled={busy} />
          </label>
        ) : null}

        <StatusMessage error={error} />
        <Button type="submit" disabled={busy} className="mt-6 w-full">
          {busy ? t("wait") : t(`${mode}.submit`)}
          {!busy ? <ArrowRightIcon /> : null}
        </Button>
      </form>

      <p className="mt-3 text-center text-sm text-[var(--muted)]">
        {mode === "login" ? t("noAccount") : t("hasAccount")}
        <StateButton className="min-h-11 cursor-pointer font-medium text-[var(--ink)] underline-offset-4 hover:underline" type="button" onClick={() => goTo(mode === "login" ? "register" : "login")}>
          {mode === "login" ? t("goRegister") : t("goLogin")}
        </StateButton>
      </p>
      {onShowTemplates ? (
        <p className="text-center text-sm text-[var(--muted)]">
          {t("browseFirst")}
          <StateButton className="min-h-11 cursor-pointer font-light underline-offset-4 hover:underline" type="button" onClick={onShowTemplates}>{t("showTemplates")}</StateButton>
        </p>
      ) : null}
    </Dialog>
  );
}
