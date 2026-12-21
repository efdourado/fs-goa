"use client";

import type { ReactNode } from "react";

import { SettingsMenu } from "./SettingsMenu";
import { Brand, cx } from "./ui";

/** The one thing to do on a page someone lands on from a link (an invite, a new password): a green pill, wide on a phone. */
export const entryButtonClass = "inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full bg-[var(--main)] px-10 text-[15px] font-medium text-white shadow-[0_10px_28px_-12px_var(--main)] transition hover:-translate-y-px hover:shadow-[0_14px_32px_-12px_var(--main)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25 disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:translate-y-0";

/** Its quieter second choice, the same shape without the fill. */
export const entryQuietButtonClass = "inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full px-6 text-[15px] text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25";

/**
 * The page a link opens: one narrow column in the middle of the screen. `bare` is for someone without the app's header
 * over it (signed out): the logo stands above the column and the language and theme wait in the corner.
 */
export function EntryPage({ bare = false, wide = false, children }: { bare?: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <main className={cx("relative mx-auto flex flex-col items-center justify-center px-4 py-12 sm:px-6", wide ? "max-w-lg" : "max-w-md", bare ? "min-h-dvh" : "min-h-[calc(100dvh-76px)]")}>
      {bare ? <div className="fixed right-4 top-4 z-10 sm:right-6 sm:top-5"><SettingsMenu /></div> : null}
      {bare ? <div className="mb-10"><Brand /></div> : null}
      {children}
    </main>
  );
}
