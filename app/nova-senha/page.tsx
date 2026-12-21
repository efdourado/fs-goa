import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { EntryPage } from "@/app/goa/entry-page";
import { NewPasswordForm } from "@/app/goa/new-password-form";

export const runtime = "nodejs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("newPasswordPage");
  return { title: `${t("title")} · Goa`, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** Where a new-password link an admin sent lands. The token rides in the URL fragment, read in the browser. */
export default function NewPasswordPage() {
  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)]">
      <EntryPage bare><NewPasswordForm /></EntryPage>
    </div>
  );
}
