"use client";

import { useFormatter, useTranslations } from "next-intl";
import { PropertyLine } from "./catalog-views";
import { useGoaFormat } from "./format";
import { isSealed } from "./reveal";
import { SharedGlyph } from "./shared-responses";
import type { ChallengeDetail, ChallengeItem, Entry, EntryTypeView, Id } from "./types";
import { AvatarMark, cardClass, CommentText, cx, sectionLabelClass } from "./ui";
import { displayAnswer, itemIdForEntry, valuesAsRecord } from "./utils";

export interface GroupPerson {
  id: Id;
  userId?: Id;
  name: string;
  isSelf: boolean;
  caption: string;
  /** Items done, out of the list, for the thin bar under the name. */
  done: number | null;
  total: number;
}

/** One person's answer to one item, read out: the rating up front, the rest as notes and comments. */
interface PersonAnswer {
  person: GroupPerson;
  rating: number | null;
  sealed: boolean;
  notes: string[];
  comments: string[];
}

/**
 * The group tab: who is in and how far each one got, then every item somebody answered (latest first), each with
 * what everyone said about it. A sealed rating stays a "rated · sealed" until the item is revealed.
 */
export function GroupAnswers({ challenge, entries, items, people, types, sharedTypes, ratingTypeId, readRating, factsOf }: {
  challenge: ChallengeDetail;
  entries: Entry[];
  items: ChallengeItem[];
  people: GroupPerson[];
  /** Each person's own forms, in order (expectation, rating…). */
  types: EntryTypeView[];
  /** The group's shared answers, one per item. */
  sharedTypes: EntryTypeView[];
  /** The rating form that "reveal together" seals, when the challenge seals one. */
  ratingTypeId: Id | null;
  readRating: (entry: Entry) => number | null;
  factsOf: (item: ChallengeItem) => readonly string[];
}) {
  const t = useTranslations("participant");
  const tc = useTranslations("common");
  const nf = useFormatter();
  const words = { yes: tc("yes"), no: tc("no") };
  const typeById = new Map(types.map((type) => [type.id, type]));
  const number = (value: number) => nf.number(value, { maximumFractionDigits: 1 });

  const cards = items.flatMap((item) => {
    const own = entries.filter((entry) => entry.userId && entry.answerScope !== "shared" && itemIdForEntry(entry) === item.id);
    const shared = sharedTypes.filter((type) => entries.some((entry) => entry.entryTypeId === type.id && entry.answerScope === "shared" && itemIdForEntry(entry) === item.id));
    if (!own.length && !shared.length) return [];
    const sealedItem = Boolean(ratingTypeId) && isSealed(challenge, item);
    const answers: PersonAnswer[] = [];
    for (const person of people) {
      const mine = own.filter((entry) => entry.userId === person.userId);
      if (!mine.length) continue;
      const answer: PersonAnswer = { person, rating: null, sealed: false, notes: [], comments: [] };
      for (const entry of mine) {
        const type = typeById.get(entry.entryTypeId ?? "");
        // A day-by-day log (a book's pages) is progress, not an answer to read out here.
        if (!type || type.cardinality === "once_per_item_day" || type.cardinality === "once_per_day") continue;
        const values = valuesAsRecord(entry.values);
        const rating = readRating(entry);
        if (rating !== null) {
          if (sealedItem && !person.isSelf && entry.entryTypeId === ratingTypeId) answer.sealed = true;
          else answer.rating = rating;
        }
        for (const field of type.fields) {
          if (!field.id) continue;
          if (type.purpose === "rating" && field.type === "rating") continue;
          if (sealedItem && !person.isSelf && entry.entryTypeId === ratingTypeId) continue;
          const shown = displayAnswer(field, values[field.id], words);
          if (!shown) continue;
          if (field.type === "text" && field.config?.multiline) answer.comments.push(shown);
          else answer.notes.push(`${field.label} ${shown}`);
        }
      }
      answers.push(answer);
    }
    if (!answers.length && !shared.length) return [];
    const rated = answers.flatMap((answer) => answer.rating === null ? [] : [answer.rating]);
    const average = rated.length && !sealedItem ? rated.reduce((sum, value) => sum + value, 0) / rated.length : null;
    const latest = own.reduce((last, entry) => {
      const at = entry.updatedAt ?? entry.submittedAt ?? "";
      return at > last ? at : last;
    }, "");
    return [{ item, answers, shared, average, latest }];
  }).sort((a, b) => b.latest.localeCompare(a.latest));

  return (
    <div className="space-y-8">
      <section>
        <h2 className={cx(sectionLabelClass, "mb-3")}>{t("groupPeopleTitle")}</h2>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {people.map((person) => (
            <li key={person.id} className={cx(cardClass, "flex min-w-0 items-center gap-3 p-3.5")}>
              <span className="grid h-9 w-9 flex-none place-items-center overflow-hidden rounded-full bg-[var(--main-line)]" aria-hidden="true"><AvatarMark /></span>
              <div className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-sm">{person.name}{person.isSelf ? ` (${t("youLabel")})` : ""}</span>
                <span className="block truncate text-xs text-[var(--muted)]">{person.caption}</span>
                {person.done !== null && person.total > 0 ? (
                  <span className="mt-2 block h-1 overflow-hidden rounded-full bg-[var(--wash-strong)]" aria-hidden="true">
                    <span className="block h-full rounded-full bg-[var(--check)]" style={{ width: `${Math.min(100, (person.done / person.total) * 100)}%` }} />
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className={cx(sectionLabelClass, "mb-3")}>{t("groupAnswersTitle")}</h2>
        {cards.length ? (
          <div className="gap-4 lg:columns-2 [&>*]:mb-4 [&>*]:break-inside-avoid">
            {cards.map(({ item, answers, shared, average }) => (
              <article key={item.id} className={cx(cardClass, "min-w-0 p-5 sm:p-6")}>
                <header className="flex items-start gap-4">
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-lg font-light tracking-[-0.03em]">{item.title}</h3>
                    <PropertyLine values={factsOf(item)} swipe className="mt-0.5" />
                  </div>
                  {average !== null ? (
                    <div className="flex-none text-right leading-none">
                      <span className="text-2xl font-light tabular-nums">{number(average)}</span>
                      <span className="mt-1 block text-[11px] text-[var(--muted)]">{t("groupAverage")}</span>
                    </div>
                  ) : null}
                </header>
                {answers.length ? (
                  <ul className="mt-4 divide-y divide-[var(--line)] border-t border-[var(--line)]">
                    {answers.map((answer) => (
                      <li key={answer.person.id} className="py-3.5 last:pb-0">
                        <div className="flex items-center gap-3">
                          <span className="grid h-7 w-7 flex-none place-items-center overflow-hidden rounded-full bg-[var(--main-line)]" aria-hidden="true"><AvatarMark /></span>
                          <span className="min-w-0 flex-1 truncate text-sm">{answer.person.name}{answer.person.isSelf ? ` (${t("youLabel")})` : ""}</span>
                          {answer.rating !== null ? <span className="flex-none text-sm font-medium tabular-nums">{number(answer.rating)}</span>
                            : answer.sealed ? <span className="flex-none text-xs text-[var(--muted)]">{t("groupSealed")}</span> : null}
                        </div>
                        {answer.notes.length ? <p className="mt-1.5 pl-10 text-xs text-[var(--muted)]">{answer.notes.join(" · ")}</p> : null}
                        {answer.comments.map((comment, index) => (
                          <div key={index} className="mt-2 pl-10 text-sm leading-6 text-[var(--ink)]"><CommentText text={comment} /></div>
                        ))}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {shared.length ? <SharedAnswers types={shared} entries={entries} itemId={item.id} /> : null}
              </article>
            ))}
          </div>
        ) : <p className={cx(cardClass, "p-5 text-sm text-[var(--muted)]")}>{t("groupAnswersEmpty")}</p>}
      </section>
    </div>
  );
}

/** The group's shared answers to an item (one each, anyone may fill them), under everyone's own. */
function SharedAnswers({ types, entries, itemId }: { types: EntryTypeView[]; entries: Entry[]; itemId: Id }) {
  const tSa = useTranslations("sharedAnswers");
  const tc = useTranslations("common");
  const f = useGoaFormat();
  const words = { yes: tc("yes"), no: tc("no") };
  return (
    <div className="mt-4 space-y-3 border-t border-[var(--line)] pt-4">
      {types.map((type) => {
        const shared = entries.find((entry) => entry.entryTypeId === type.id && itemIdForEntry(entry) === itemId && entry.answerScope === "shared");
        if (!shared) return null;
        const values = valuesAsRecord(shared.values);
        const shown = type.fields.filter((field) => field.id && displayAnswer(field, values[field.id], words));
        return (
          <div key={type.id} className="rounded-xl border border-[var(--main-line)] bg-[var(--main-soft)]/25 px-4 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--main-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--main-strong)]"><SharedGlyph />{tSa("badge")}</span>
              <strong className="text-sm font-medium">{type.name}</strong>
            </div>
            <dl className="mt-2 space-y-1">
              {shown.map((field) => (
                <div key={field.id} className="flex flex-wrap items-baseline gap-x-2">
                  <dt className="text-xs text-[var(--muted)]">{field.label}</dt>
                  <dd className="text-base font-light">{displayAnswer(field, values[field.id as Id], words)}</dd>
                </div>
              ))}
            </dl>
            {shared.lastEditedByName ? <p className="mt-2 text-[11px] text-[var(--muted)]">{tSa("lastEdited", { name: shared.lastEditedByName, when: f.dateTime(shared.updatedAt) })}</p> : null}
          </div>
        );
      })}
    </div>
  );
}
