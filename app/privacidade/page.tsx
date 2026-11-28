import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { SettingsMenu } from "@/app/goa/SettingsMenu";
import { CONTACT_EMAIL, DotList } from "@/app/goa/screens/about";
import { Brand } from "@/app/goa/ui";

export const runtime = "nodejs";

interface Section { title: string; body: string[] }

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("privacy");
  return { title: `${t("title")} · Goa`, description: t("lede") };
}

/** The privacy policy: server-rendered, readable without JavaScript, linked from Google's sign-in consent screen. */
export default async function PrivacyPage() {
  const t = await getTranslations("privacy");
  const sections = t.raw("sections") as Section[];
  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <header className="border-b border-[var(--edge)] bg-[var(--canvas)]/92 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-2xl items-center justify-between px-4 sm:h-[76px] sm:px-6">
          <Link href="/" className="rounded-xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25"><Brand /></Link>
          <SettingsMenu />
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-10 pb-24 sm:px-6 sm:py-14">
        <h1 className="text-3xl font-medium tracking-[-0.04em] sm:text-4xl">{t("title")}</h1>
        <p className="mt-3 text-base leading-7 text-[var(--muted)]">{t("lede")}</p>
        <p className="mt-2 text-sm text-[var(--muted)]">{t("updated")}</p>

        {sections.map((section) => (
          <section key={section.title} className="mt-12">
            <h2 className="text-xl font-light tracking-[-0.02em]">{section.title}</h2>
            <div className="mt-4">
              <DotList items={section.body.map((body) => ({ body }))} />
            </div>
          </section>
        ))}

        <section className="mt-12">
          <h2 className="text-xl font-light tracking-[-0.02em]">{t("contactTitle")}</h2>
          <p className="mt-4 text-[15px] leading-7">
            {t("contactBody")}{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="underline underline-offset-4 hover:text-[var(--muted)]">{CONTACT_EMAIL}</a>
          </p>
        </section>
      </main>
    </div>
  );
}
