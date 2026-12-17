"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { type ReactNode, useState, useSyncExternalStore } from "react";

import { BottomSheet } from "../bottom-sheet";
import { FeedbackForm } from "../FeedbackForm";
import { BackButton, PageHeading } from "../ui";

interface Point { title: string; body: string }

export const CONTACT_EMAIL = "ed320819@gmail.com";

/** One section of the page: a small heading and whatever it holds. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="text-xl font-light tracking-[-0.02em]">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** The page's one list style: a quiet dot, an optional bold lead, then the line. The privacy page uses it too. */
export function DotList({ items }: { items: { title?: string; body: string }[] }) {
  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <li key={`${item.title ?? ""}${item.body}`} className="flex gap-3 text-[15px] leading-7">
          <span aria-hidden="true" className="mt-[11px] h-1.5 w-1.5 flex-none rounded-full bg-[var(--muted)]" />
          <span>
            {item.title ? <strong className="font-medium">{item.title}. </strong> : null}
            {item.body}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * About Goa — scannable, not an essay: how it works, what's inside, how to write a comment and the ranking, each a
 * short dotted list.
 */
const noSubscribe = () => () => {};

export function AboutScreen({ onBack, backLabel }: { onBack: () => void; backLabel?: string }) {
  const t = useTranslations("about");
  const tf = useTranslations("feedbackPage");
  // The old /feedback page redirects to /sobre#feedback, which opens the form here.
  const fromLink = useSyncExternalStore(noSubscribe, () => location.hash === "#feedback", () => false);
  const [feedbackOpen, setFeedbackOpen] = useState<boolean | null>(null);
  const showFeedback = feedbackOpen ?? fromLink;
  function closeFeedback() {
    setFeedbackOpen(false);
    if (location.hash === "#feedback") history.replaceState(history.state, "", location.pathname + location.search);
  }
  const steps = t.raw("steps") as Point[];
  const features = t.raw("features") as Point[];
  const writing = t.raw("writing") as Point[];
  const ranking = t.raw("ranking") as string[];
  return (
    <main className="mx-auto max-w-3xl px-4 py-8 pb-24 sm:px-6 sm:py-12">
      <BackButton onClick={onBack} label={backLabel ?? t("back")} className="mb-6" />
      <PageHeading title={t("title")} description={t("lede")} />

      <Section title={t("stepsTitle")}>
        <DotList items={steps} />
      </Section>

      <Section title={t("featuresTitle")}>
        <DotList items={features} />
      </Section>

      <Section title={t("writingTitle")}>
        <DotList items={writing} />
      </Section>

      <Section title={t("rankingTitle")}>
        <DotList items={ranking.map((body) => ({ body }))} />
      </Section>

      <footer className="mt-12 space-y-2 text-sm text-[var(--muted)]">
        <p>{t("byline")}</p>
        <p>
          {t("feedbackNudge")}{" "}
          <button type="button" onClick={() => setFeedbackOpen(true)} className="cursor-pointer underline underline-offset-4 hover:text-[var(--ink)]">{t("feedbackLink")}</button>
        </p>
        <p className="pt-4"><Link href="/privacidade" className="underline underline-offset-4 hover:text-[var(--ink)]">{t("privacyLink")}</Link></p>
      </footer>
      {showFeedback ? (
        <BottomSheet tall title={tf("title")} onClose={closeFeedback}>
          <FeedbackForm />
        </BottomSheet>
      ) : null}
    </main>
  );
}
