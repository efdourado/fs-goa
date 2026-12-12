import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { NewPasswordForm } from "@/app/goa/new-password-form";
import { SettingsMenu } from "@/app/goa/SettingsMenu";
import { Brand } from "@/app/goa/ui";

export const runtime = "nodejs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("newPasswordPage");
  return { title: `${t("title")} · Goa`, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** Where a new-password link an admin sent lands. The token rides in the URL fragment, read in the browser. */
export default async function NewPasswordPage() {
  const t = await getTranslations("newPasswordPage");
  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <header className="border-b border-[var(--edge)] bg-[var(--canvas)]/92 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-md items-center justify-between px-4 sm:h-[76px] sm:px-6">
          <Link href="/" className="rounded-xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25"><Brand /></Link>
          <SettingsMenu />
        </div>
      </header>
      <main className="mx-auto max-w-md px-4 py-10 sm:px-6 sm:py-16">
        <h1 className="text-3xl font-medium tracking-[-0.04em]">{t("title")}</h1>
        <div className="mt-8">
          <NewPasswordForm />
        </div>
      </main>
    </div>
  );
}
