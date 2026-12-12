"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";

import { apiRequest } from "./api";
import { useGoaFormat } from "./format";
import { Button, cardClass, cx, Field, inputClass, StatusMessage } from "./ui";

// Mirror of `PASSWORD_MIN_LENGTH` in lib/security — the server rejects shorter.
const PASSWORD_MIN_LENGTH = 10;

type Stage =
  | { kind: "checking" }
  | { kind: "invalid" }
  | { kind: "form"; token: string; username: string }
  | { kind: "done" };

/** Reads the token from the fragment, asks who it is for, then takes the new password. */
export function NewPasswordForm() {
  const t = useTranslations("newPasswordPage");
  const f = useGoaFormat();
  const [stage, setStage] = useState<Stage>({ kind: "checking" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Read once, before any effect clears it (a dev double-run of the effect would find the fragment gone).
  const [token] = useState(() => (typeof window === "undefined" ? "" : window.location.hash.slice(1)));

  useEffect(() => {
    // Off the address bar at once, so the token isn't left in history or a screenshot.
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    let live = true;
    const check = token
      ? apiRequest<{ username: string }>("/api/auth/reset/check", { method: "POST", body: { token } })
      : Promise.reject(new Error("no token"));
    check
      .then((link) => { if (live) setStage({ kind: "form", token, username: link.username }); })
      .catch(() => { if (live) setStage({ kind: "invalid" }); });
    return () => { live = false; };
  }, [token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stage.kind !== "form") return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== String(form.get("confirmation") ?? "")) {
      setError(t("mismatch"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiRequest("/api/auth/reset", { method: "POST", body: { token: stage.token, password } });
      setStage({ kind: "done" });
    } catch (cause) {
      setError(f.error(cause));
    } finally {
      setBusy(false);
    }
  }

  if (stage.kind === "checking") {
    return <p className="text-sm text-[var(--muted)]" role="status">{t("checking")}</p>;
  }
  if (stage.kind === "invalid") {
    return (
      <section className={cx(cardClass, "p-6 sm:p-8")}>
        <h2 className="text-lg font-medium">{t("invalid")}</h2>
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("invalidHint")}</p>
      </section>
    );
  }
  if (stage.kind === "done") {
    return (
      <section className={cx(cardClass, "p-6 sm:p-8")}>
        <h2 className="text-lg font-medium">{t("done")}</h2>
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("doneHint")}</p>
        <Link href="/" className="mt-6 inline-flex min-h-10 items-center rounded-xl bg-[var(--main)] px-4 text-sm font-medium text-white shadow-[var(--elevate-1)] hover:opacity-90">{t("signIn")}</Link>
      </section>
    );
  }
  return (
    <form className={cx(cardClass, "space-y-5 p-6 sm:p-8")} onSubmit={submit}>
      <div>
        <p className="text-sm font-medium">{t("for", { username: stage.username })}</p>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("lede")}</p>
      </div>
      {/* The username rides along hidden so a password manager files the new password under the right account. */}
      <input type="text" name="username" autoComplete="username" value={stage.username} readOnly hidden />
      <Field label={t("password")} hint={t("hint")}>
        <input className={inputClass} name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} disabled={busy} />
      </Field>
      <Field label={t("confirmation")}>
        <input className={inputClass} name="confirmation" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} disabled={busy} />
      </Field>
      <StatusMessage error={error} />
      <Button type="submit" className="w-full" disabled={busy}>{busy ? t("saving") : t("save")}</Button>
    </form>
  );
}
