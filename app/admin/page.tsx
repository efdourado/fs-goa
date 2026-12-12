import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { sessionFromToken } from "@/lib/auth";
import { SESSION_COOKIE_NAME } from "@/lib/security";

import GoaApp from "../GoaApp";

export const dynamic = "force-dynamic";

export const metadata = { title: "Goa · gestão", robots: { index: false, follow: false } };

/** The platform console is a screen of the app (its header, its dock); anyone else gets the plain 404. */
export default async function AdminPage() {
  const store = await cookies();
  const session = await sessionFromToken(store.get(SESSION_COOKIE_NAME)?.value ?? null);
  if (!session?.user.platformAdmin) notFound();
  return <GoaApp />;
}
