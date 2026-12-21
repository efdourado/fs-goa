"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";

import { apiRequest } from "./api";
import { entryButtonClass } from "./entry-page";
import { useGoaFormat } from "./format";
import { NewPasswordFields } from "./new-password-fields";
import { StateButton } from "./state-button";
import { cx, StatusMessage } from "./ui";

type Stage =
  | { kind: "checking" }
  | { kind: "invalid" }
  | { kind: "form"; token: string; username: string }
  | { kind: "done" };

const entryTitle = "text-balance text-4xl font-light leading-tight tracking-[-0.04em] text-[var(--ink)]";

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
      <div className="text-center" role="status">
        <h1 className={entryTitle}>{t("invalid")}</h1>
        <p className="mx-auto mt-4 max-w-sm text-balance text-sm leading-6 text-[var(--muted)]">{t("invalidHint")}</p>
      </div>
    );
  }
  if (stage.kind === "done") {
    return (
      <div className="w-full text-center" role="status">
        <h1 className={entryTitle}>{t("done")}</h1>
        <p className="mx-auto mt-4 max-w-sm text-balance text-sm leading-6 text-[var(--muted)]">{t("doneHint")}</p>
        <Link href="/" className={cx(entryButtonClass, "mt-10")}>{t("signIn")}</Link>
      </div>
    );
  }
  return (
    <form className="w-full" onSubmit={submit}>
      <div className="mb-8 text-center">
        <p className="text-base leading-7 text-[var(--muted)]">{t.rich("for", { username: stage.username, b: (chunks) => <strong className="font-semibold text-[var(--ink)]">{chunks}</strong> })}</p>
        <h1 className={cx(entryTitle, "mt-1")}>{t("title")}</h1>
      </div>
      {/* The username rides along hidden so a password manager files the new password under the right account. */}
      <input type="text" name="username" autoComplete="username" value={stage.username} readOnly hidden />
      <NewPasswordFields disabled={busy} />
      <StatusMessage error={error} />
      <StateButton type="submit" className={cx(entryButtonClass, "mt-8")} disabled={busy}>{busy ? t("saving") : t("save")}</StateButton>
    </form>
  );
}
