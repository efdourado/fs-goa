"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { useGoaFormat } from "./format";
import type { ChallengeItem, Entry, Id } from "./types";
import { AvatarMark, cardClass, cx, ListMoreButton } from "./ui";
import { itemIdForEntry } from "./utils";

/** How many recent entries show before "Show more", and how many it can ever reach. */
const RECENT_PREVIEW = 4;
const RECENT_MAX = 8;

export interface GroupActivityPerson {
  userId: Id;
  name: string;
  isSelf: boolean;
}

/**
 * The group tab: what everyone is up to, in one box. Four figures (entries made, items everyone finished, items no one
 * has touched, the latest entry and whose), then the latest few entries, "who logged what, when". Ratings and comments
 * live in Results, never here, so a sealed rating can't slip out through this tab.
 */
export function GroupActivity({ entries, items, people, doneBy, today }: {
  entries: Entry[];
  items: ChallengeItem[];
  people: GroupActivityPerson[];
  /** Whether a person has finished an item, by the challenge's own rule. */
  doneBy: (userId: Id, itemId: Id) => boolean;
  /** Today's date key (YYYY-MM-DD), for "3 days ago". */
  today: string;
}) {
  const t = useTranslations("participant");
  const f = useGoaFormat();
  const [expanded, setExpanded] = useState(false);
  const nameOf = new Map(people.map((person) => [person.userId, person.isSelf ? t("youLabel") : person.name]));
  const titleOf = new Map(items.map((item) => [item.id, item.title]));

  // Everyone's own entries, newest first (a shared answer has no single author to name).
  const own = entries
    .filter((entry) => entry.userId && nameOf.has(entry.userId))
    .map((entry) => ({ entry, at: entry.submittedAt ?? entry.updatedAt ?? "" }))
    .filter((row) => row.at)
    .sort((a, b) => b.at.localeCompare(a.at));
  const touched = new Set(entries.flatMap((entry) => {
    const itemId = itemIdForEntry(entry);
    return itemId ? [itemId] : [];
  }));
  const doneByAll = people.length ? items.filter((item) => people.every((person) => doneBy(person.userId, item.id))).length : 0;
  const untouched = items.filter((item) => !touched.has(item.id)).length;
  const latest = own[0];
  const daysAgo = (at: string) => Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${at.slice(0, 10)}T00:00:00Z`)) / 86_400_000));

  const recent = own.slice(0, RECENT_MAX);
  const shown = expanded ? recent : recent.slice(0, RECENT_PREVIEW);
  const hiddenCount = recent.length - shown.length;

  const figure = (value: string, label: string, extra?: string) => (
    <div className="min-w-0">
      <p className="text-3xl font-light leading-none tracking-[-0.04em] tabular-nums">
        {value}{extra ? <span className="ml-1 text-base text-[var(--muted)]">{extra}</span> : null}
      </p>
      <p className="mt-1.5 truncate text-xs text-[var(--muted)]">{label}</p>
    </div>
  );

  return (
    <section className={cx(cardClass, "min-w-0 p-5 sm:p-6")}>
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        {figure(String(own.length), t("groupStatEntries", { count: own.length }))}
        {items.length ? figure(String(doneByAll), t("groupStatAllDone"), t("groupStatOf", { total: items.length })) : null}
        {items.length ? figure(String(untouched), t("groupStatUntouched", { count: untouched })) : null}
        {latest
          ? figure(t("groupAgo", { days: daysAgo(latest.at) }), people.find((person) => person.userId === latest.entry.userId)?.isSelf
            ? t("groupStatLastSelf")
            : t("groupStatLast", { name: nameOf.get(latest.entry.userId!) ?? "" }))
          : figure("–", t("groupStatLastNone"))}
      </div>

      <h2 className="mt-6 border-t border-[var(--line)] pt-5 text-base font-normal">{t("groupRecentTitle")}</h2>
      {recent.length ? (
        <>
          <ol className="mt-2">
            {shown.map(({ entry, at }) => {
              const itemId = itemIdForEntry(entry);
              const title = itemId ? titleOf.get(itemId) : undefined;
              return (
                <li key={entry.id} className="flex items-center gap-3 py-2.5">
                  <span className="grid size-6 flex-none place-items-center overflow-hidden rounded-full bg-[var(--main-line)]" aria-hidden="true"><AvatarMark /></span>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {title
                      ? t.rich("groupRecentLine", { name: nameOf.get(entry.userId!) ?? "", item: title, who: (chunks) => <span className="text-[var(--muted)]">{chunks}</span> })
                      : t.rich("groupRecentLineNoItem", { name: nameOf.get(entry.userId!) ?? "", who: (chunks) => <span className="text-[var(--muted)]">{chunks}</span> })}
                  </span>
                  <span className="flex-none text-xs tabular-nums text-[var(--muted)]">{f.date(at)}</span>
                </li>
              );
            })}
          </ol>
          {hiddenCount > 0 || expanded ? (
            <div className="mt-1 border-t border-[var(--line)]">
              <ListMoreButton expanded={expanded} onClick={() => setExpanded((open) => !open)}>
                {expanded ? t("groupShowLess") : t("groupShowMore", { count: hiddenCount })}
              </ListMoreButton>
            </div>
          ) : null}
        </>
      ) : <p className="mt-2 text-sm text-[var(--muted)]">{t("groupRecentEmpty")}</p>}
    </section>
  );
}
