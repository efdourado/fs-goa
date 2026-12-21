"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { StateButton } from "./state-button";
import { CheckCircle, cx } from "./ui";

// Mirror of `PASSWORD_MIN_LENGTH` in lib/security: the server rejects shorter.
const PASSWORD_MIN_LENGTH = 10;
/** Counted as the server counts: characters, not UTF-16 halves. */
const longEnough = (password: string) => Array.from(password).length >= PASSWORD_MIN_LENGTH;

const HAND = "M6.2 33c-1.3-4.5-1.8-9.5-1.3-13.6L5.7 13c.2-1.7 2.5-1.7 2.7 0 0-2.9.3-3.7 1.5-3.7s1.5.9 1.5 2.4c.1-1.4.6-2.1 1.6-2.1 1.1 0 1.5.9 1.5 2.3v5.3c0 2.6-1.1 3.8-2.3 5.1-1.2 1.3-1.6 5-1.5 10.7Z";

/** A monkey with its hands over its eyes while the password is hidden; they drop when it's shown. Drawn, so it looks the same on every device. */
function MonkeyIcon({ looking }: { looking: boolean }) {
  const face = useId();
  const hands = cx("transition-transform duration-300 ease-out motion-reduce:transition-none", looking && "translate-y-[24px]");
  return (
    <svg viewBox="0 3 32 25" className="h-6 w-[30px]" aria-hidden="true">
      <clipPath id={face}><circle cx="16" cy="15.5" r="11.5" /></clipPath>
      <g fill="#8a5a3c"><circle cx="4.6" cy="15.5" r="3.9" /><circle cx="27.4" cy="15.5" r="3.9" /><circle cx="16" cy="15.5" r="11.5" /></g>
      <g fill="#eec39a"><circle cx="3.9" cy="15.5" r="1.9" /><circle cx="28.1" cy="15.5" r="1.9" /></g>
      <path fill="#f3cda6" d="M16 9.6c-1.2-1.3-2.7-1.8-4.2-1.8-3 0-5.2 2.4-5.2 5.3 0 1.8.8 3.2 1.7 4.2-.5.8-.8 1.7-.8 2.6 0 3.6 3.8 6 8.5 6s8.5-2.4 8.5-6c0-.9-.3-1.8-.8-2.6.9-1 1.7-2.4 1.7-4.2 0-2.9-2.2-5.3-5.2-5.3-1.5 0-3 .5-4.2 1.8Z" />
      <g fill="#33231a"><circle cx="11.8" cy="13.4" r="1.75" /><circle cx="20.2" cy="13.4" r="1.75" /></g>
      <g fill="#fff"><circle cx="12.4" cy="12.8" r=".55" /><circle cx="20.8" cy="12.8" r=".55" /></g>
      <path fill="none" stroke="#33231a" strokeLinecap="round" strokeWidth="1.15" d="M15.1 17.3h.01M16.9 17.3h.01M12.2 20.3c1 1.5 2.3 2.1 3.8 2.1s2.8-.6 3.8-2.1" />
      <g clipPath={`url(#${face})`}>
        <g className={hands} fill="#a87350" stroke="#6b4329" strokeWidth=".9" strokeLinecap="round" strokeLinejoin="round">
          <path d={HAND} /><path d="M8.4 13v2.6M11.4 11.7v3.6" />
          <g transform="matrix(-1 0 0 1 32 0)"><path d={HAND} /><path d="M8.4 13v2.6M11.4 11.7v3.6" /></g>
        </g>
      </g>
    </svg>
  );
}

/**
 * Choosing a password, wherever it happens: one box with a line per field, a monkey that shows them all, and the two
 * things it needs ticking themselves off while typing. The form reads the fields by name: `currentPassword` (only
 * with `current`), `password` and `confirmation`.
 */
export function NewPasswordFields({ current = false, disabled }: {
  /** Ask for the password in use first. */
  current?: boolean;
  disabled: boolean;
}) {
  const t = useTranslations("newPasswordPage");
  const [shown, setShown] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const rules = [
    { met: longEnough(password), label: t("ruleLength", { count: PASSWORD_MIN_LENGTH }) },
    { met: password !== "" && password === confirmation, label: t("ruleMatch") },
  ];
  const type = shown ? "text" : "password";
  const row = "flex min-h-[62px] cursor-text flex-col justify-center px-4 py-2";
  const name = "text-xs text-[var(--muted)]";
  const input = "w-full bg-transparent text-base text-[var(--ink)] outline-none disabled:cursor-not-allowed disabled:text-[var(--muted)]";
  return (
    <div>
      <div className="relative rounded-2xl border border-[var(--control-line)] transition duration-300 focus-within:border-[var(--field-focus)] focus-within:shadow-[0_0_0_2px_var(--field-halo)]">
        <div className="divide-y divide-[var(--line)]">
        {current ? (
          <label className={cx(row, "pr-14")}>
            <span className={name}>{t("current")}</span>
            <input className={input} name="currentPassword" type={type} autoComplete="current-password" required disabled={disabled} spellCheck={false} autoCapitalize="none" />
          </label>
        ) : null}
        <label className={cx(row, "pr-14")}>
          <span className={name}>{t("password")}</span>
          <input className={input} name="password" type={type} autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} disabled={disabled} spellCheck={false} autoCapitalize="none" onChange={(event) => setPassword(event.target.value)} />
        </label>
        <label className={row}>
          <span className={name}>{t("confirmation")}</span>
          <input className={input} name="confirmation" type={type} autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} disabled={disabled} spellCheck={false} autoCapitalize="none" onChange={(event) => setConfirmation(event.target.value)} />
        </label>
        </div>
        {/* Placed by its wrapper: the shared button style sets a position of its own. */}
        <span className="absolute right-2 top-2.5">
          <StateButton type="button" onClick={() => setShown((value) => !value)} aria-pressed={shown} aria-label={t("show")} title={shown ? t("hide") : t("show")} className="grid h-10 w-10 cursor-pointer place-items-center rounded-full text-[var(--muted)] transition hover:bg-[var(--wash)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25">
            <MonkeyIcon looking={shown} />
          </StateButton>
        </span>
      </div>
      <ul className="mt-3.5 flex flex-wrap gap-x-5 gap-y-2 px-1 text-[13px]">
        {rules.map((rule) => (
          <li key={rule.label} className={cx("flex items-center gap-2 transition-colors", rule.met ? "text-[var(--ink)]" : "text-[var(--muted)]")}>
            <CheckCircle on={rule.met} className="!h-4 !w-4" />
            {rule.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
