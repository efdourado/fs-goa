"use client";

import { StateButton } from "./state-button";

import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";

import { apiRequest } from "./api";
import { useGoaFormat } from "./format";
import { Button, cx, inputClass, labelClass, StatusMessage } from "./ui";

const IMPACTS = ["blocked", "effort", "minor", "idea"] as const;

/** Same rule as the server's `usefulFeedbackText`: enough characters, with a letter or digit among them. */
function useful(value: string, min: number) {
  const clean = value.trim();
  return Array.from(clean).length >= min && /[\p{L}\p{N}]/u.test(clean);
}

/** A chosen pill reads in ink (light on dark, dark on light), never in the accent. */
const chosen = "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]";
const unchosen = "border-[var(--line)] text-[var(--muted)] hover:border-[var(--control-line)] hover:text-[var(--ink)]";

/** The * after a question that must be answered (the field itself carries `required`). */
const star = <span className="ml-0.5 text-[var(--danger)]" aria-hidden="true">*</span>;

export function FeedbackForm() {
  const t = useTranslations("feedbackPage");
  const locale = useLocale();
  const f = useGoaFormat();
  // Unanswered until tapped; "partly" is an answer but sends null, like no answer.
  const [succeeded, setSucceeded] = useState<"yes" | "no" | "partly" | null>(null);
  const [ease, setEase] = useState<number | null>(null);
  const [impact, setImpact] = useState<(typeof IMPACTS)[number] | "">("");
  const [area, setArea] = useState("");
  const [goal, setGoal] = useState("");
  const ready = useful(area, 2) && useful(goal, 5) && impact !== "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await apiRequest("/api/feedback", {
        method: "POST",
        body: {
          area: area.trim(),
          goal: goal.trim(),
          succeeded: succeeded === "yes" ? true : succeeded === "no" ? false : null,
          ease,
          friction: String(form.get("friction") ?? "").trim() || null,
          impact,
          wish: String(form.get("wish") ?? "").trim() || null,
          route: typeof location !== "undefined" ? location.pathname : null,
          website: String(form.get("website") ?? ""),
          locale,
        },
      });
      setDone(true);
    } catch (cause) {
      setError(f.error(cause));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <section className="py-6 text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[var(--ok-soft)] text-2xl text-[var(--ok)]" aria-hidden="true">✓</span>
        <h2 className="mt-6 text-2xl font-light tracking-[-0.03em]">{t("thanksTitle")}</h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[var(--muted)]">{t("thanksBody")}</p>
      </section>
    );
  }

  return (
    <form className="space-y-6" onSubmit={submit}>
      <p className="text-sm leading-6 text-[var(--muted)]">{t("lede")}</p>
      {/* A trap for bots: hidden from people and screen readers, so anything typed here means a script. */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="sr-only" defaultValue="" />
      <label className="block">
        <span className={labelClass}>{t("q1")}{star}</span>
        <input className={inputClass} name="area" required maxLength={200} placeholder={t("q1Placeholder")} value={area} onChange={(event) => setArea(event.target.value)} />
      </label>

      <label className="block">
        <span className={labelClass}>{t("q2")}{star}</span>
        <textarea className={inputClass} name="goal" required rows={2} maxLength={400} value={goal} onChange={(event) => setGoal(event.target.value)} />
      </label>

      <fieldset>
        <legend className={labelClass}>{t("q3a")}</legend>
        <div className="flex flex-wrap gap-2">
          {(["yes", "no", "partly"] as const).map((value) => (
            <StateButton
              key={value}
              type="button"
              aria-pressed={succeeded === value}
              onClick={() => setSucceeded(succeeded === value ? null : value)}
              className={cx(
                "min-h-9 rounded-full border px-4 text-sm transition",
                succeeded === value ? chosen : unchosen,
              )}
            >
              {value === "yes" ? t("yes") : value === "no" ? t("no") : t("partly")}
            </StateButton>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className={labelClass}>{t("q3b")}</legend>
        <div className="flex gap-1.5">
          {[1, 2, 3, 4, 5].map((value) => (
            <StateButton
              key={value}
              type="button"
              aria-pressed={ease === value}
              aria-label={String(value)}
              onClick={() => setEase(value === ease ? null : value)}
              className={cx(
                "grid h-10 w-10 place-items-center rounded-full border text-sm transition",
                ease === value ? chosen : unchosen,
              )}
            >
              {value}
            </StateButton>
          ))}
        </div>
        <p className="mt-1 text-xs text-[var(--muted)]">{t("q3bScale")}</p>
      </fieldset>

      <label className="block">
        <span className={labelClass}>{t("q4")}</span>
        <textarea className={inputClass} name="friction" rows={3} maxLength={4000} />
      </label>

      <fieldset>
        <legend className={labelClass}>{t("q5")}{star}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {IMPACTS.map((value) => (
            <StateButton
              key={value}
              type="button"
              aria-pressed={impact === value}
              onClick={() => setImpact(value)}
              className={cx(
                "min-h-11 rounded-full border px-5 text-left text-sm transition",
                impact === value ? chosen : unchosen,
              )}
            >
              {t(`impact.${value}`)}
            </StateButton>
          ))}
        </div>
      </fieldset>

      <label className="block">
        <span className={labelClass}>{t("q7")}</span>
        <textarea className={inputClass} name="wish" rows={3} maxLength={4000} />
      </label>

      <StatusMessage error={error} />
      {/* Send stays pinned to the sheet's bottom edge while the questions scroll. */}
      {/* Over the sheet's bottom padding (--modal-pad), so nothing shows under it and no gap is left beneath. */}
      <div className="sticky bottom-[calc(var(--modal-pad)*-1)] z-10 -mx-[var(--modal-x)] -mb-[var(--modal-pad)] grid border-t border-[var(--line)] bg-[var(--paper)] px-[var(--modal-x)] pb-[var(--modal-gap)] pt-4">
        <Button type="submit" disabled={busy || !ready}>{busy ? t("sending") : t("send")}</Button>
      </div>
    </form>
  );
}
