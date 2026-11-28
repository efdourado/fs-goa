"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";

import { API_PATHS, apiRequest } from "../api";
import { useGoaFormat } from "../format";
import type { OAuthPending } from "../types";
import { ArrowRightIcon, Button, inputClass, labelClass, StatusMessage } from "../ui";
import { Dialog } from "../dialog";
import { ProviderMark } from "./auth";

/**
 * The step after Google / Apple when the provider alone can't settle it: a new person picks their username, or
 * someone whose e-mail already has a Goa account proves it is theirs (its password, once) so the two join and no
 * second account is made.
 */
export function OAuthFinishScreen({ returnTo, onCancel }: { returnTo: string; onCancel: () => void }) {
  const t = useTranslations("auth.finish");
  const tp = useTranslations("auth.providers");
  const f = useGoaFormat();
  const [pending, setPending] = useState<OAuthPending | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<OAuthPending>(API_PATHS.auth.oauthPending, { signal: controller.signal })
      .then(setPending)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setLoadError(f.error(cause));
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await apiRequest(API_PATHS.auth.oauthComplete, {
        method: "POST",
        body: pending.kind === "link"
          ? { password: String(form.get("password") ?? "") }
          : { name: String(form.get("name") ?? ""), username: String(form.get("username") ?? "") },
        csrfToken: "",
      });
      // A full load: the session cookie is new, and every cached signed-out view should go with it.
      window.location.replace(returnTo);
    } catch (cause) {
      setError(f.error(cause));
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    await apiRequest(API_PATHS.auth.oauthCancel, { method: "POST", body: {}, csrfToken: "" }).catch(() => undefined);
    onCancel();
  }

  const provider = pending ? tp(pending.provider) : "";

  return (
    <Dialog
      title={loadError ? t("expiredHeading") : !pending ? t("loading") : pending.kind === "link" ? t("linkHeading") : t("signupHeading")}
      onClose={() => (loadError ? onCancel() : void cancel())}
      busy={busy}
      narrow
    >
      {loadError ? (
        <div>
          <p className="text-sm leading-6 text-[var(--muted)]">{loadError}</p>
          <Button className="mt-6 w-full" onClick={onCancel}>{t("backToLogin")}<ArrowRightIcon /></Button>
        </div>
      ) : !pending ? (
        <p className="text-sm text-[var(--muted)]" role="status">{t("loading")}</p>
      ) : (
        <>
          <p className="text-sm leading-6 text-[var(--muted)]">
            {pending.kind === "link"
              ? t("linkBody", { provider, username: pending.username })
              : t("signupBody")}
          </p>

          <div className="mt-5 flex items-center gap-3 rounded-full border border-[var(--line)] bg-[var(--paper)] py-2 pr-5 pl-2">
            <span className="grid h-9 w-9 flex-none place-items-center rounded-full border border-[var(--line)] bg-white text-black">
              <ProviderMark provider={pending.provider} />
            </span>
            <span className="min-w-0">
              <span className="block text-xs text-[var(--muted)]">{t("connectedWith", { provider })}</span>
              <span className="block truncate text-sm font-medium">{pending.email ?? t("noEmail")}</span>
            </span>
          </div>

          <form className="mt-6 space-y-4" onSubmit={submit}>
            {pending.kind === "link" ? (
              <label>
                <span className={labelClass}>{t("passwordLabel", { username: pending.username })}</span>
                <input className={inputClass} name="password" type="password" autoComplete="current-password" required disabled={busy} />
                <span className="mt-1 mb-3 block text-xs text-[var(--muted)]">{t("passwordHint", { provider })}</span>
              </label>
            ) : (
              <>
                <label>
                  <span className={labelClass}>{t("nameLabel")}</span>
                  <input className={inputClass} name="name" autoComplete="name" required maxLength={80} defaultValue={pending.name} disabled={busy} />
                </label>
                <label>
                  <span className={labelClass}>{t("usernameLabel")}</span>
                  <span className="relative block">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[var(--muted)]" aria-hidden="true">@</span>
                    <input className={`${inputClass} pl-8`} name="username" autoComplete="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,31}" defaultValue={pending.suggestedUsername} disabled={busy} spellCheck={false} />
                  </span>
                  <span className="mt-1 mb-3 block text-xs text-[var(--muted)]">{t("usernameHint")}</span>
                </label>
              </>
            )}

            <StatusMessage error={error} />
            <Button type="submit" disabled={busy} className="mt-6 w-full">
              {busy ? t("wait") : pending.kind === "link" ? t("linkSubmit") : t("signupSubmit")}
              {!busy ? <ArrowRightIcon /> : null}
            </Button>
          </form>

        </>
      )}
    </Dialog>
  );
}
