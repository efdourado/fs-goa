"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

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
 * About Goa — scannable, not an essay: how it works, what's inside and the ranking, each a short dotted list.
 */
export function AboutScreen({ onBack, backLabel }: { onBack: () => void; backLabel?: string }) {
  const t = useTranslations("about");
  const steps = t.raw("steps") as Point[];
  const features = t.raw("features") as Point[];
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

      <Section title={t("rankingTitle")}>
        <DotList items={ranking.map((body) => ({ body }))} />
      </Section>

      <footer className="mt-12 space-y-2 text-sm text-[var(--muted)]">
        <p>{t("byline")}</p>
        <p>
          {t("feedbackNudge")}{" "}
          <Link href="/feedback" className="underline underline-offset-4 hover:text-[var(--ink)]">{t("feedbackLink")}</Link>
        </p>
        <p className="pt-4"><Link href="/privacidade" className="underline underline-offset-4 hover:text-[var(--ink)]">{t("privacyLink")}</Link></p>
      </footer>
    </main>
  );
}
