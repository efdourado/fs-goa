"use client";

import { StateButton } from "../state-button";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";

import { monthCells } from "../checkin-days";
import { CloseIcon, cx, modalIconButtonClass } from "../ui";
import type { ChallengeDetail, Entry, Id } from "../types";
import { parseCommentBlocks } from "../utils";
import {
  buildExportModel, coverLines, longestStreak, type DocChapter, type DocColor, type DocEntry, type DocItem,
  type DocFact, type DocMark, type DocMonthFact, type DocMonthLine, type DocPerson, type DocStat, type ExportModel,
} from "./model";

type Section = "cover" | "rules" | "items" | "diary" | "records";

function tone(color: DocColor | undefined): string {
  return color ? `xd-c-${color}` : "";
}

/** Ink unless the challenge has real stages: then each stage keeps its colour. Nothing else is coloured. */
function stageTone(chapter: DocChapter | undefined): string {
  return chapter?.staged ? tone(chapter.color) : "";
}

/** The day as a date at noon in São Paulo, so the calendar day never shifts. */
function dayDate(day: string): Date {
  return new Date(`${day}T12:00:00-03:00`);
}

function useDoc() {
  const t = useTranslations("exportDoc");
  const format = useFormatter();
  const locale = useLocale();
  const number = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }), [locale]);
  const score = useMemo(() => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), [locale]);
  // A property's number (an altitude, a harvest year): grouped only from five digits, so 2025 never reads "2.025".
  const plain = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1, useGrouping: "min2" }), [locale]);
  return {
    t,
    n: (value: number) => number.format(value),
    /** The ranking score, to two decimals like everywhere else it ranks. */
    score: (value: number) => score.format(value),
    plain: (value: number) => plain.format(value),
    day: (day: string | null, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
      day ? format.dateTime(dayDate(day), options as never) : "—",
  };
}

type Doc = ReturnType<typeof useDoc>;

/** A 0–5 row of dots, halves included, for a rating out of `max`. */
function Dots({ value, max }: { value: number; max: number }) {
  const scaled = Math.round((value / max) * 5 * 2) / 2;
  return (
    <span className="xd-dots" aria-hidden="true">
      {Array.from({ length: 5 }, (_, index) => (
        <i key={index} className={scaled >= index + 1 ? "on" : scaled >= index + 0.5 ? "half" : undefined} />
      ))}
    </span>
  );
}

/** A comment as on the app's words page: the quote mark is drawn, so marks typed around a passage are left out. */
function CommentBlocks({ text }: { text: string }) {
  return (
    <>
      {parseCommentBlocks(text).map((block, index) =>
        block.kind === "divider" ? <hr key={index} />
          : block.kind === "quote" ? <blockquote key={index}>{block.text.replace(/^["“”]\s*/, "").replace(/\s*["“”]$/, "")}</blockquote>
            : <p key={index}>{block.text}</p>,
      )}
    </>
  );
}

/** A short answer in the reader's terms: a number with their decimal mark, a date spelled out. */
function answerText(value: DocEntry["values"][number], doc: Doc): string {
  if (value.number !== null) return value.unit ? `${doc.n(value.number)} ${value.unit}` : doc.n(value.number);
  if (value.type === "date" && /^\d{4}-\d{2}-\d{2}/.test(value.text)) return doc.day(value.text.slice(0, 10));
  return value.text;
}

/** An item's property in the reader's terms, like an answer. */
function factText(fact: DocFact, doc: Doc): string {
  if (fact.number !== null) return fact.unit ? `${doc.plain(fact.number)} ${fact.unit}` : doc.plain(fact.number);
  if (fact.type === "date" && /^\d{4}-\d{2}-\d{2}/.test(fact.text)) return doc.day(fact.text.slice(0, 10));
  return fact.text;
}

/** A month's answers to one field: the average, the most common choice, how often it was yes. */
function monthFactText(fact: DocMonthFact, doc: Doc): string {
  // A big average (steps) in whole numbers; a small one (hours, a rating) keeps its decimal.
  if (fact.kind === "average") return `${fact.label} ${doc.n(fact.value >= 100 ? Math.round(fact.value) : fact.value)}${fact.unit ? ` ${fact.unit}` : ""}`;
  if (fact.kind === "choice") return doc.t("monthChoice", { label: fact.label, value: fact.text });
  return doc.t("monthYes", { label: fact.label, count: fact.count, total: fact.of });
}

/**
 * A month of check-ins at a glance: each average or most common choice a big figure with its name under it, four to a row
 * between hairlines; each yes/no a short bar filled by how often it was yes.
 */
function MonthGlance({ line, doc, head }: { line: DocMonthLine; doc: Doc; head: string | null }) {
  const yes = line.facts.filter((fact) => fact.kind === "yes");
  return (
    <div className="xd-glance">
      {head ? <p className="xd-glance-head">{head}</p> : null}
      <div className="xd-figs">
        {line.facts.map((fact, index) => fact.kind === "average" ? (
          <div className="xd-fig" key={index}>
            <b>{doc.n(fact.value >= 100 ? Math.round(fact.value) : fact.value)}{fact.unit ? <small>{fact.unit}</small> : null}</b>
            <span>{fact.label}</span>
          </div>
        ) : fact.kind === "choice" ? (
          <div className="xd-fig" key={index}>
            <b>{fact.text}</b>
            <span>{doc.t("monthChoiceLabel", { label: fact.label })}</span>
          </div>
        ) : null)}
      </div>
      {yes.length ? (
        <div className="xd-yes">
          {yes.map((fact) => fact.kind === "yes" ? (
            <div key={fact.label}>
              <span>{fact.label}</span>
              <i><s style={{ width: `${fact.of ? Math.round((fact.count / fact.of) * 100) : 0}%` }} /></i>
              <b>{doc.t("monthYesCount", { count: fact.count, total: fact.of })}</b>
            </div>
          ) : null)}
        </div>
      ) : null}
    </div>
  );
}

/** Dates are opt-in ("Dates" in the toolbar): an optional date field is left out unless they're asked for. */
function printed(value: DocEntry["values"][number], showDates: boolean): boolean {
  return showDates || value.type !== "date" || value.required;
}

/** A rating answer's number, from its text ("3,5"). */
function ratingNumber(value: DocEntry["values"][number]): number | null {
  const number = Number(value.text.replace(",", "."));
  return value.type === "rating" && Number.isFinite(number) ? number : null;
}

/**
 * One answer: the ratings first, up to three a row, each its small label over its dots; then every other short
 * value as a ledger line in two columns (the label, a dotted lead, the answer), a hairline under each. The comments
 * follow as paragraphs.
 */
function EntryBody({ entry, doc, showDates, ledgerOnly = false }: {
  entry: DocEntry; doc: Doc; showDates: boolean;
  /** In a narrow column, the ratings are ledger lines like every other short answer. */
  ledgerOnly?: boolean;
}) {
  const short = entry.values.filter((value) => !value.long && printed(value, showDates));
  const ratings = ledgerOnly ? [] : short.filter((value) => ratingNumber(value) !== null);
  const rest = short.filter((value) => !ratings.includes(value));
  const long = entry.values.filter((value) => value.long);
  return (
    <>
      {ratings.length ? (
        <div className="xd-ratings">
          {ratings.map((value, index) => (
            <div className="xd-field" key={index}>
              <span>{value.label}</span>
              <b><Dots value={ratingNumber(value)!} max={value.scale ?? 5} /><small>{doc.n(ratingNumber(value)!)}</small></b>
            </div>
          ))}
        </div>
      ) : null}
      {rest.length ? (
        <div className="xd-ledger">
          {rest.map((value, index) => (
            <div key={index}>
              <span>{value.label}</span>
              <i aria-hidden="true" />
              <b>{answerText(value, doc)}</b>
            </div>
          ))}
        </div>
      ) : null}
      {long.map((value, index) => (
        <div className="xd-text" key={index}>
          {long.length > 1 ? <span className="xd-text-label">{value.label}</span> : null}
          <CommentBlocks text={value.text} />
        </div>
      ))}
    </>
  );
}

/** A circle with a wavy edge (a little seal): the average's mark on the cover plot. */
function wavyCircle(cx: number, cy: number, radius: number, waves = 10, depth = 0.32): string {
  const points = Array.from({ length: 120 }, (_, index) => {
    const angle = (index / 120) * Math.PI * 2;
    const r = radius + depth * Math.sin(waves * angle);
    return `${(cx + r * Math.cos(angle)).toFixed(2)} ${(cy + r * Math.sin(angle)).toFixed(2)}`;
  });
  return `M ${points.join(" L ")} Z`;
}

/**
 * The whole challenge on one line: every rated title is a dot on the rating scale, stacked when they tie. The best
 * and the letdown are named, and a wavy-edged seal marks the average. Drawn in mm (1 unit = 1 mm of the 178 mm page).
 */
function ScorePlot({ model, doc }: { model: ExportModel; doc: Doc }) {
  const rated = model.chapters.flatMap((chapter) => chapter.items).filter((item) => item.score !== null);
  if (!rated.length) return null;
  const W = 178;
  const left = 8;
  const right = W - 8;
  const top = Math.max(model.ratingMax, ...rated.map((item) => item.score!));
  const low = Math.min(...rated.map((item) => item.score!));
  // From half a point under the lowest average (on a half-point line) to the top of the scale.
  const halfFrom = Math.max(0, Math.floor((low - 0.5) * 2) / 2);
  const step = top - halfFrom > 3 ? 1 : 0.5;
  // Whole-point ticks start on a whole number.
  const from = step === 1 ? Math.floor(halfFrom) : halfFrom;
  const x = (value: number) => left + ((value - from) / Math.max(1e-9, top - from)) * (right - left);
  // Ties share a column; the columns are what's drawn.
  const columns = new Map<number, DocItem[]>();
  for (const item of rated) {
    const key = Math.round(item.score! * 10) / 10;
    columns.set(key, [...(columns.get(key) ?? []), item]);
  }
  const best = model.champion;
  const worst = model.disappointment;
  // A column holds up to STACK dots; a taller one shows STACK − 1 and a vertical "⋮" on top, so ties never
  // outgrow the cover. The named best and letdown go first, so they're always among the dots drawn.
  const STACK = 4;
  for (const [key, items] of columns) columns.set(key, [...items].sort((a, b) => Number(b === best || b === worst) - Number(a === best || a === worst)));
  const shownIn = (column: DocItem[]) => (column.length > STACK ? STACK - 1 : column.length);
  const tallest = Math.min(STACK, Math.max(...[...columns.values()].map((items) => items.length)));
  const r = 2.4;
  const gap = r * 2.25;
  const labels = 18;
  const axis = labels + 6 + tallest * gap;
  const height = axis + 25;
  const positionOf = (item: DocItem) => {
    const key = Math.round(item.score! * 10) / 10;
    const column = columns.get(key)!;
    // An overflowing column's top slot is the "⋮"; the leader line stops above it.
    const slots = column.length > STACK ? STACK : column.length;
    return { cx: x(key), cy: axis - r - 1.2 - column.indexOf(item) * gap, columnTop: axis - r - 1.2 - (slots - 1) * gap - r };
  };
  // A label near an edge reads inwards; two close labels split left and right.
  const close = best && worst ? Math.abs(x(best.score!) - x(worst.score!)) < 44 : false;
  const anchor = (cx: number, side: "best" | "worst") => close ? (side === "best" ? "start" : "end") : cx < left + 22 ? "start" : cx > right - 22 ? "end" : "middle";
  const ticks: number[] = [];
  for (let value = from; value <= top + 1e-9; value += step) ticks.push(Math.round(value * 10) / 10);
  const solo = model.people.filter((person) => person.key !== "shared").length <= 1;
  const named = (item: DocItem, side: "best" | "worst") => {
    const { cx, columnTop } = positionOf(item);
    const textAnchor = anchor(cx, side);
    const tx = textAnchor === "start" ? cx - 1 : textAnchor === "end" ? cx + 1 : cx;
    return (
      <g key={side}>
        <line x1={cx} x2={cx} y1={labels - 5} y2={columnTop - 1.2} stroke="#1b1b1f" strokeWidth={0.35} strokeDasharray={side === "worst" ? "0.8 0.8" : undefined} />
        <text x={tx} y={5} fontSize={4.2} fontWeight={600} textAnchor={textAnchor}>{item.title}</text>
        <text x={tx} y={10} fontSize={3.4} textAnchor={textAnchor} className="soft">{doc.t(side === "best" ? "plotBest" : "plotWorst", { value: item.ranked ? doc.score(item.score!) : doc.n(item.score!) })}</text>
      </g>
    );
  };
  const average = model.overallAvg;
  return (
    <div className="xd-plot">
      <p className="xd-plot-label">{doc.t("plotTitle", { count: rated.length })}</p>
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={doc.t("plotTitle", { count: rated.length })}>
        <line x1={left} x2={right} y1={axis} y2={axis} stroke="#1b1b1f" strokeWidth={0.5} />
        {ticks.map((value) => (
          <g key={value}>
            <line x1={x(value)} x2={x(value)} y1={axis - 1} y2={axis + 1} stroke="#1b1b1f" strokeWidth={0.4} />
            <text x={x(value)} y={axis + 6.5} fontSize={3.4} textAnchor="middle" className="faint">{doc.n(value)}</text>
          </g>
        ))}
        {[...columns.entries()].filter(([, column]) => column.length > STACK).map(([key]) => {
          const cy = axis - r - 1.2 - (STACK - 1) * gap;
          return <g key={`more-${key}`} fill="#98948a">{[-1.5, 0, 1.5].map((dy) => <circle key={dy} cx={x(key)} cy={cy + dy} r={0.55} />)}</g>;
        })}
        {rated.map((item) => {
          const { cx, cy } = positionOf(item);
          const column = columns.get(Math.round(item.score! * 10) / 10)!;
          if (column.indexOf(item) >= shownIn(column)) return null;
          if (item === best) return <circle key={item.id} cx={cx} cy={cy} r={r + 0.6} fill="#1b1b1f" />;
          if (item === worst) return <circle key={item.id} cx={cx} cy={cy} r={r} fill="#faf8f3" stroke="#1b1b1f" strokeWidth={0.6} />;
          return <circle key={item.id} cx={cx} cy={cy} r={r} fill="#98948a" />;
        })}
        {best ? named(best, "best") : null}
        {worst ? named(worst, "worst") : null}
        {average !== null ? (
          <g>
            <path d={wavyCircle(x(average), axis + 13, 2.6)} fill="#1b1b1f" />
            <text x={x(average)} y={axis + 21.5} fontSize={3.4} textAnchor="middle" className="soft">{doc.t(solo ? "plotAverageSolo" : "plotAverage", { value: doc.n(average) })}</text>
          </g>
        ) : null}
      </svg>
    </div>
  );
}

function Cover({ challenge, model, doc }: { challenge: ChallengeDetail; model: ExportModel; doc: Doc }) {
  // A zero says nothing on a cover (a challenge that hasn't started yet): only the numbers there are.
  const stats = model.stats.filter((stat) => !("value" in stat) || stat.value > 0);
  const lines = coverLines(challenge.title);
  const longest = Math.max(...lines.map((line) => line.length), 1);
  const size = Math.max(34, Math.min(92, Math.floor(610 / (longest * 0.68))));
  const names = model.people.filter((person) => person.key !== "shared").map((person) => person.name);
  const eyebrow = names.length === 0 ? doc.t("eyebrowSolo")
    : names.length === 1 ? doc.t("presentsOne", { name: names[0] })
      : names.length <= 4 ? doc.t("presents", { names: `${names.slice(0, -1).join(", ")} & ${names.at(-1)}` })
        : doc.t("presentsGroup", { count: names.length });
  // The challenge's own period when it has one (a running one is still going); else the days something was logged.
  const range = challenge.startsOn && challenge.endsOn
    ? doc.t("range", { from: doc.day(challenge.startsOn.slice(0, 10)), to: doc.day(challenge.endsOn.slice(0, 10)) })
    : model.firstDay
    ? model.firstDay === model.lastDay ? doc.day(model.firstDay) : doc.t("range", { from: doc.day(model.firstDay), to: doc.day(model.lastDay) })
    : null;
  return (
    <section className="xd-cover">
      <p className="xd-eyebrow">{eyebrow}</p>
      <h1 className="xd-cover-title" style={{ fontSize: `min(${size}px, calc((100vw - 40px) / ${(longest * 0.7).toFixed(2)}))` }}>
        {lines.map((line, index) => (
          <span key={index}>{line}</span>
        ))}
      </h1>
      <p className="xd-cover-lede">{challenge.description?.trim() || doc.t("coverLede", { title: challenge.title })}</p>
      {range ? <p className="xd-eyebrow" style={{ marginTop: "6mm" }}>{range}</p> : null}
      {model.hasRatings ? <ScorePlot model={model} doc={doc} /> : null}
      {stats.length ? (
        <div className="xd-stats">
          {stats.map((stat) => <StatBlock key={stat.kind} stat={stat} doc={doc} />)}
        </div>
      ) : <div className="xd-stats-none" />}
    </section>
  );
}

function StatBlock({ stat, doc }: { stat: DocStat; doc: Doc }) {
  const value = stat.kind === "years" ? `${stat.from}–${stat.to}`
    : stat.kind === "runtime" ? `~${doc.n(stat.hours)}h`
      : stat.kind === "streak" ? doc.t("streakValue", { count: stat.value })
      : doc.n(stat.value);
  return (
    <div className="xd-stat">
      <b>{value}</b>
      <span>{doc.t(`stats.${stat.kind}`)}</span>
    </div>
  );
}

function HowItWorks({ challenge, doc }: { challenge: ChallengeDetail; doc: Doc }) {
  const rules = challenge.ruleSections ?? [];
  return (
    <section className="xd-page">
      <h2 className="xd-h2">{doc.t("rulesTitle")}</h2>
      {/* One card for all of them; it may run onto the next page, a rule never splits. */}
      <ol className="xd-card is-long xd-rules">
        {rules.map((rule, index) => (
          <li key={index}>
            <span className="xd-rule-number">{index + 1}</span>
            <div>
              <h3>{rule.title}</h3>
              {rule.description ? <p className="xd-rule-text">{rule.description}</p> : null}
              {rule.topics?.length ? (
                <ol>
                  {rule.topics.map((topic, topicIndex) => (
                    <li key={topicIndex}>
                      <h4><span>{index + 1}.{topicIndex + 1}</span>{topic.title}</h4>
                      {topic.description ? <p className="xd-rule-text">{topic.description}</p> : null}
                    </li>
                  ))}
                </ol>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * One row per person on an item card: their scores on one line (the expectation first, it came first) and their
 * comments under it, without the entry types: the field label already says "Nota". `scoreShown`: the rating beside
 * the title already is this one person's, so an entry's single rating isn't repeated in the row; several rating
 * fields (criteria) stay, since the title only holds their average.
 */
function byPerson(entries: DocEntry[], scoreShown = false): DocEntry[] {
  const rows = new Map<string, DocEntry[]>();
  for (const entry of entries) rows.set(entry.personKey, [...(rows.get(entry.personKey) ?? []), entry]);
  return [...rows.values()].map((own) => {
    const ordered = [...own].sort((a, b) => Number(b.purpose === "expectation") - Number(a.purpose === "expectation"));
    const values = ordered.flatMap((entry) => {
      const scored = entry.values.filter((value) => value.score);
      return scoreShown && entry.rating !== null && scored.length === 1 ? entry.values.filter((value) => value !== scored[0]) : entry.values;
    });
    return {
      ...ordered[0],
      values: [...values.filter((value) => !value.long), ...values.filter((value) => value.long)],
      children: ordered.flatMap((entry) => entry.children),
    };
  });
}

interface PersonBlock {
  key: string;
  /** Their one rating of the title, printed big beside the name. */
  rating: { value: number; max: number } | null;
  /** What they expected, the open dot on their line. */
  expected: { value: number; max: number } | null;
  /** Everything else they answered (criteria, other fields, comments). */
  entry: DocEntry | null;
  progress: DocItem["progress"];
}

/** An item's log as one block per person, in the challenge's order, with the rating and the expectation taken out for the line. */
function personBlocks(item: DocItem, people: Map<string, DocPerson>, ratingMax: number): PersonBlock[] {
  const order = [...people.keys()];
  const place = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  const keys = [...new Set([...item.entries.map((entry) => entry.personKey), ...item.progress.map((row) => row.personKey)])]
    .sort((a, b) => place(a) - place(b));
  return keys.map((key) => {
    const own = item.entries.filter((entry) => entry.personKey === key);
    const drawn = new Set<DocEntry["values"][number]>();
    const expectations = own.filter((entry) => entry.purpose === "expectation").flatMap((entry) => entry.values.filter((value) => ratingNumber(value) !== null));
    const expected = expectations.length === 1 ? expectations[0] : null;
    if (expected) drawn.add(expected);
    const typed = own.filter((entry) => entry.rating !== null).flatMap((entry) => {
      const scored = entry.values.filter((value) => value.score);
      return scored.length ? scored : entry.values.filter((value) => ratingNumber(value) !== null);
    });
    // A rating made of one field is said by the big number; criteria stay below it, which only holds their average.
    if (typed.length === 1) drawn.add(typed[0]);
    const value = item.ratings.find((rating) => rating.personKey === key)?.value ?? null;
    return {
      key,
      rating: value !== null ? { value, max: typed[0]?.scale ?? ratingMax } : null,
      expected: expected ? { value: ratingNumber(expected)!, max: expected.scale ?? ratingMax } : null,
      entry: byPerson(own.map((entry) => ({ ...entry, values: entry.values.filter((row) => !drawn.has(row)) })))[0] ?? null,
      progress: item.progress.filter((row) => row.personKey === key),
    };
  });
}

/** From what they expected (open dot, its small number under it) to the rating they gave (full dot), on one scale. */
function RatingLine({ rating, expected, doc }: Pick<PersonBlock, "rating" | "expected"> & { doc: Doc }) {
  if (!rating && !expected) return null;
  const at = (point: { value: number; max: number }) => Math.max(0, Math.min(100, (point.value / point.max) * 100));
  const to = rating ? at(rating) : null;
  const from = expected ? at(expected) : null;
  return (
    <div className={cx("xd-line-track", from !== null && "has-expected")}>
      <i className="rail" aria-hidden="true" />
      {to !== null && from !== null ? <i className="move" aria-hidden="true" style={{ left: `${Math.min(to, from)}%`, width: `${Math.abs(to - from)}%` }} /> : null}
      {/* Exactly as expected: the open dot becomes a ring around the full one. */}
      {from !== null ? <i className={cx("open", from === to && "is-met")} aria-hidden="true" style={{ left: `${from}%` }} /> : null}
      {to !== null ? <i className="full" aria-hidden="true" style={{ left: `${to}%` }} /> : null}
      {from !== null ? <small style={{ left: `${from}%` }}>{doc.n(expected!.value)}</small> : null}
    </div>
  );
}

/** How many people sit side by side: two or four in pairs, otherwise three; pairs too when somebody wrote a lot. */
function peopleColumns(blocks: PersonBlock[]): number {
  const wordy = blocks.some((block) => block.entry?.values.some((value) => value.long && value.text.length > 320));
  if (blocks.length <= 2) return Math.max(1, blocks.length);
  return blocks.length === 4 || wordy ? 2 : 3;
}

/** The people of an item, side by side (a last row with fewer people shares the whole width): name and rating, the line from expectation to rating, then what they wrote. */
function PeopleGrid({ blocks, people, doc, showDates }: { blocks: PersonBlock[]; people: Map<string, DocPerson>; doc: Doc; showDates: boolean }) {
  const columns = peopleColumns(blocks);
  const rows = Array.from({ length: Math.ceil(blocks.length / columns) }, (_, index) => blocks.slice(index * columns, (index + 1) * columns));
  // One of them expected something: everyone's line keeps the room for that number, so the comments start level.
  const expecting = blocks.some((block) => block.expected);
  return (
    <div className={cx("xd-people", expecting && "is-expecting")}>
      {rows.map((row, index) => (
        <div className="xd-people-row" key={index} style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }}>
          {row.map((block) => (
            <section className="xd-person" key={block.key}>
              <header>
                <h4>{people.get(block.key)?.name ?? "—"}</h4>
                {/* No rating: the space keeps the name level with the others. */}
                <b>{block.rating ? doc.n(block.rating.value) : "\u00a0"}</b>
              </header>
              <RatingLine rating={block.rating} expected={block.expected} doc={doc} />
              {block.entry ? <EntryBody entry={block.entry} doc={doc} showDates={showDates} ledgerOnly /> : null}
              {block.progress.map((line) => (
                <div className="xd-person-progress" key={line.label ?? ""}>
                  {line.label ? <span>{line.label}</span> : null}
                  <ProgressSummary row={line} doc={doc} />
                </div>
              ))}
            </section>
          ))}
        </div>
      ))}
    </div>
  );
}

function ItemCard({ item, chapter, model, doc, people, showWhen, running }: {
  item: DocItem; chapter: DocChapter; model: ExportModel; doc: Doc; people: Map<string, DocPerson>; showWhen: boolean;
  /** The challenge is still going: an item nobody logged yet is simply still to come. */
  running: boolean;
}) {
  const multiPeople = model.people.length > 1;
  const number = <span className="xd-num">{String(item.number).padStart(2, "0")}</span>;
  // The item's own properties (origin, roast…) join its year and author on the quiet line under the title: the
  // value alone says enough, only a yes/no keeps its label.
  const facts = item.facts.map((fact) => (fact.type === "boolean" ? `${fact.label} ${fact.text}` : factText(fact, doc)));
  const parts = [item.subtitle, ...item.meta, ...facts, showWhen && item.lastDay ? doc.day(item.lastDay) : null].filter(Boolean);
  const meta = parts.length ? <p>{parts.join(" · ")}</p> : null;
  // Nothing logged: the title and its properties, no empty tiles. Still to come while the challenge runs; once it's
  // over, the same quiet face as an empty updates panel.
  if (!item.entries.length && !item.progress.length) {
    return (
      <article className={`xd-card is-empty ${stageTone(chapter)}`}>
        <header className="xd-card-head">
          {number}
          <div className="xd-card-title"><h3>{item.title}</h3>{meta}</div>
          {running ? null : <span className="xd-card-face" aria-hidden="true">ᴖ̈</span>}
        </header>
      </article>
    );
  }
  const blocks = multiPeople ? personBlocks(item, people, model.ratingMax) : [];
  const long = (multiPeople ? blocks.length > 6 : item.entries.length > 5) || item.entries.some((entry) => entry.values.some((value) => value.long && value.text.length > 600));
  // The title's one general rating sits at the far right of its name. Alone, a score that is one field (the Nota) is
  // simply the first of the ratings below when that fills their rows evenly, so it isn't said twice.
  const ratingCount = new Set(item.entries.flatMap((entry) => entry.values.filter((value) => value.type === "rating").map((value) => value.label))).size;
  const oneFieldScore = item.entries.some((entry) => entry.values.filter((value) => value.score).length === 1);
  const scoreInRow = !multiPeople && oneFieldScore && ratingCount % 2 === 0;
  // Alone, a row left with nothing to print (its one answer is the score beside the title) is just a divider over
  // nothing, so it goes; a comment or any other answer keeps it.
  const rows = multiPeople ? [] : byPerson(item.entries, model.hasRatings && !scoreInRow && !item.ranked)
    .filter((entry) => entry.values.some((value) => value.long || printed(value, showWhen)));
  return (
    <article className={`xd-card ${stageTone(chapter)}${long ? " is-long" : ""}`}>
      <header className="xd-card-head">
        {number}
        <div className="xd-card-title"><h3>{item.title}</h3>{meta}</div>
        {model.hasRatings && !scoreInRow ? (
          <div className="xd-score">
            <span>{doc.t(item.ranked ? "goaScore" : "rating")}</span>
            <b>{item.score !== null
              ? <><Dots value={item.score} max={model.ratingMax} />{item.ranked ? doc.score(item.score) : doc.n(item.score)}</>
              : <small>{doc.t("noRating")}</small>}</b>
          </div>
        ) : null}
      </header>
      {item.note ? <p className="xd-lead"><b>{doc.t("about")} </b>{item.note}</p> : null}
      {multiPeople ? <PeopleGrid blocks={blocks} people={people} doc={doc} showDates={showWhen} /> : rows.length || item.progress.length ? (
        // Alone, the rows need no name: it's all yours.
        <dl className="xd-rows">
          {rows.map((entry) => (
            <div className="xd-row is-solo" key={entry.id}>
              <dd><EntryBody entry={entry} doc={doc} showDates={showWhen} /></dd>
            </div>
          ))}
          {item.progress.map((row) => (
            <div className="xd-row" key={`progress-${row.personKey}`}>
              <dt>{row.label ? <small>{row.label}</small> : null}</dt>
              {/* Not every day (a book club logs dozens): how much, over how many days, from when to when. */}
              <dd><ProgressSummary row={row} doc={doc} /></dd>
            </div>
          ))}
        </dl>
      ) : null}
    </article>
  );
}

function Items({ model, doc, people, showWhen, running }: { model: ExportModel; doc: Doc; people: Map<string, DocPerson>; showWhen: boolean; running: boolean }) {
  const itemCount = model.chapters.reduce((sum, chapter) => sum + chapter.items.length, 0);
  // Only real stages get a heading; a long list's colour runs are just colour.
  const labelled = model.chapters.some((chapter) => chapter.staged);
  // What the two dots of a person's line are, in the challenge's own words, said once at the top.
  const everyEntry = model.people.length > 1 ? model.chapters.flatMap((chapter) => chapter.items.flatMap((item) => item.entries)) : [];
  const expectedLabel = everyEntry.find((entry) => entry.purpose === "expectation")?.values.find((value) => value.type === "rating")?.label;
  return (
    <section className="xd-page">
      <h2 className="xd-h2">{doc.t("itemsTitle")}</h2>
      <p className="xd-lede">{doc.t("itemsLede", { items: itemCount, chapters: labelled ? model.chapters.length : 0 })}</p>
      {expectedLabel ? <p className="xd-key"><i className="open" aria-hidden="true" />{expectedLabel}<i className="full" aria-hidden="true" />{doc.t("rating")}</p> : null}
      {model.chapters.map((chapter, index) => (
        <div key={chapter.index}>
          {labelled ? (
            <div className={`xd-chapter ${stageTone(chapter)}${index === 0 ? " xd-first-chapter" : ""}`}>
              <h3>{doc.t("chapter", { n: index + 1 })}{chapter.title ? ` · ${chapter.title}` : ""}</h3>
              {chapter.subtitle ? <p>{chapter.subtitle}</p> : null}
            </div>
          ) : index === 0 ? <div style={{ height: "4mm" }} /> : null}
          {chapter.items.map((item) => <ItemCard key={item.id} item={item} chapter={chapter} model={model} doc={doc} people={people} showWhen={showWhen} running={running} />)}
        </div>
      ))}
    </section>
  );
}

/** A person's progress on one item in a line: "129 pages in 22 days · 29 Mar – 3 May". */
function ProgressSummary({ row, doc }: { row: DocItem["progress"][number]; doc: Doc }) {
  const days = [...new Set(row.points.map((point) => point.day).filter((day): day is string => Boolean(day)))].sort();
  const short = (day: string) => doc.day(day, { day: "numeric", month: "short" });
  const range = days.length > 1 ? `${short(days[0])} – ${short(days.at(-1)!)}` : days.length ? short(days[0]) : null;
  const amount = row.total !== null
    ? (row.unit ? `${doc.n(row.total)} ${row.unit}` : doc.n(row.total))
    : row.points.length === 1 ? row.points[0].text : doc.t("progressEntries", { count: row.points.length });
  return (
    <p className="xd-line">
      <b>{amount}</b>
      {days.length > 1 ? <span className="xd-soft">{doc.t("progressDays", { count: days.length })}</span> : null}
      {range ? <span className="xd-soft">{range}</span> : null}
    </p>
  );
}

const WEEK = [0, 1, 2, 3, 4, 5, 6];

function Diary({ model, doc, people }: { model: ExportModel; doc: Doc; people: Map<string, DocPerson> }) {
  const entryCount = model.diary.reduce((sum, month) => sum + month.entries.length, 0);
  const dayCount = model.diary.reduce((sum, month) => sum + month.days.length, 0);
  const multiPeople = model.people.length > 1;
  // A Sunday-first week, named in the reader's language (4 Jan 2026 was a Sunday).
  const weekdays = WEEK.map((offset) => doc.day(`2026-01-${String(4 + offset).padStart(2, "0")}`, { weekday: "narrow" }));
  return (
    <section className="xd-page">
      <h2 className="xd-h2">{doc.t(model.sessionMode ? "diaryTitleSessions" : "diaryTitle")}</h2>
      <p className="xd-lede">{doc.t("diaryLede", { entries: entryCount, days: dayCount })}</p>
      {model.diary.map((month) => {
        const logged = new Map(month.days.map((row) => [row.day, row.personKeys]));
        return (
          <div className="xd-month" key={month.month || "undated"}>
            <div className="xd-month-head">
              {month.month ? (
                <h3>{doc.day(`${month.month}-15`, { month: "long" })} <span>{month.month.slice(0, 4)}</span></h3>
              ) : <h3>{doc.t("undated")}</h3>}
              <p>{doc.t("monthDays", { count: month.days.length })}</p>
            </div>
            <div className="xd-month-body">
              {month.month ? (
                <div className="xd-cal" aria-hidden="true">
                  {weekdays.map((name, index) => <span key={index}>{name}</span>)}
                  {monthCells(month.month).map((day, index) => {
                    if (!day) return <i key={index} />;
                    // A marked day; ringed when more than one person logged it.
                    const keys = logged.get(day);
                    return <i key={index} className={keys ? `on${keys.length > 1 ? " many" : ""}` : undefined}>{Number(day.slice(8))}</i>;
                  })}
                </div>
              ) : <div />}
              {/* The days are on the calendar; beside it, the month in a few lines rather than every one of them. */}
              {month.summary.length && !model.sessionMode ? (
                <div className="xd-glances">
                  {month.summary.map((line) => (
                    <MonthGlance key={`${line.name}-${line.personKey}`} line={line} doc={doc}
                      head={month.summary.length > 1 || multiPeople ? `${line.name}${multiPeople ? ` · ${people.get(line.personKey)?.name ?? ""}` : ""} · ${doc.n(line.times)}×` : null} />
                  ))}
                </div>
              ) : month.summary.length ? (
                <table className="xd-sets xd-summary">
                  <tbody>
                    {month.summary.map((line) => {
                      const person = people.get(line.personKey);
                      return (
                        <tr key={`${line.name}-${line.personKey}`}>
                          <td>
                            {line.name}
                            {multiPeople ? <span className="xd-who">{person?.name}</span> : null}
                          </td>
                          <td className="xd-times">{doc.n(line.times)}×</td>
                          <td>
                            {/* The numbers are the month's averages, said once at the start. */}
                            {line.facts.some((fact) => fact.kind === "average") ? <span className="xd-avg">{doc.t("monthAverage")} </span> : null}
                            {line.facts.map((fact) => monthFactText(fact, doc)).join(" · ")}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : <div />}
            </div>
          </div>
        );
      })}
    </section>
  );
}

const mark = (value: DocMark, doc: Doc) => `${doc.n(value.value)}${value.unit ? ` ${value.unit}` : ""}`;

/**
 * A workout in one page: no exercise lists month by month (those only repeat themselves), just how often it
 * happened. A few numbers, every month as a small calendar, and which weekdays carried it.
 */
function WorkoutOverview({ model, doc }: { model: ExportModel; doc: Doc }) {
  const sessions = model.diary.reduce((sum, month) => sum + month.entries.length, 0);
  const days = model.diary.flatMap((month) => month.days.map((row) => row.day)).sort();
  const span = days.length ? Math.round((dayDate(days.at(-1)!).getTime() - dayDate(days[0]).getTime()) / 86_400_000) + 1 : 0;
  const weeks = Math.max(1, Math.ceil(span / 7));
  const byWeekday = WEEK.map(() => 0);
  for (const day of days) byWeekday[dayDate(day).getDay()] += 1;
  const peak = Math.max(1, ...byWeekday);
  const favourite = byWeekday.indexOf(Math.max(...byWeekday));
  const weekday = (offset: number, style: "narrow" | "long") => doc.day(`2026-01-${String(4 + offset).padStart(2, "0")}`, { weekday: style });
  const stats = [
    { value: doc.n(sessions), label: doc.t("workout.sessions") },
    { value: doc.n(Math.round((sessions / weeks) * 10) / 10), label: doc.t("workout.perWeek") },
    { value: doc.t("streakValue", { count: longestStreak(days) }), label: doc.t("stats.streak") },
    { value: weekday(favourite, "long"), label: doc.t("workout.favourite") },
  ];
  return (
    <section className="xd-page">
      <h2 className="xd-h2">{doc.t("diaryTitleSessions")}</h2>
      <p className="xd-lede">{doc.t("workout.lede", { sessions, weeks })}</p>
      <div className="xd-stats xd-stats-top">
        {stats.map((stat) => <div className="xd-stat" key={stat.label}><b>{stat.value}</b><span>{stat.label}</span></div>)}
      </div>
      <div className="xd-months">
        {model.diary.filter((month) => month.month).map((month) => {
          const logged = new Map(month.days.map((row) => [row.day, row.personKeys]));
          return (
            <div className="xd-mini" key={month.month}>
              <div className="xd-mini-head">
                <h3>{doc.day(`${month.month}-15`, { month: "long" })} <span>{month.month.slice(0, 4)}</span></h3>
                <p>{doc.n(month.entries.length)}</p>
              </div>
              <div className="xd-cal" aria-hidden="true">
                {WEEK.map((offset) => <span key={offset}>{weekday(offset, "narrow")}</span>)}
                {monthCells(month.month).map((day, index) => {
                  if (!day) return <i key={index} />;
                  const keys = logged.get(day);
                  return <i key={index} className={keys ? `on${keys.length > 1 ? " many" : ""}` : undefined}>{Number(day.slice(8))}</i>;
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="xd-rhythm">
        <p className="xd-plot-label">{doc.t("workout.rhythm")}</p>
        <div className="xd-rhythm-bars">
          {WEEK.map((offset) => (
            <div key={offset} className={offset === favourite ? "top" : undefined}>
              <b>{doc.n(byWeekday[offset])}</b>
              <i style={{ height: `${(byWeekday[offset] / peak) * 100}%` }} />
              <span>{weekday(offset, "narrow")}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Each exercise once: how often, where it started, its best set, and how far it moved. */
function Records({ model, doc, showDates }: { model: ExportModel; doc: Doc; showDates: boolean }) {
  return (
    <section className="xd-page">
      <h2 className="xd-h2">{doc.t("recordsTitle")}</h2>
      <p className="xd-lede">{doc.t("recordsLede")}</p>
      <div className="xd-table-wrap">
        <table className="xd-table">
          <thead>
            <tr>
              <th aria-hidden="true" />
              <th>{doc.t("col.item")}</th>
              <th className="score">{doc.t("col.sessions")}</th>
              <th>{doc.t("col.first")}</th>
              <th>{doc.t("col.best")}</th>
              <th>{doc.t("col.gain")}</th>
              {showDates ? <th>{doc.t("col.date")}</th> : null}
            </tr>
          </thead>
          <tbody>
            {model.records.map((record, index) => {
              const gain = record.best && record.first !== null ? record.best.lead.value - record.first : null;
              return (
                <tr key={record.itemId}>
                  <td className="num">{String(index + 1).padStart(2, "0")}</td>
                  <td className="title">{record.title}</td>
                  <td className="score">{doc.n(record.sessions)}</td>
                  <td className="small muted">{record.best && record.first !== null ? mark({ ...record.best.lead, value: record.first }, doc) : null}</td>
                  <td className="small">
                    {record.best ? <><b>{mark(record.best.lead, doc)}</b>{record.best.rest.length ? <span className="muted"> · {record.best.rest.map((row) => `${row.label} ${mark(row, doc)}`).join(" · ")}</span> : null}</> : null}
                  </td>
                  <td className={cx("small", gain && gain > 0 ? "gain" : "muted")}>{gain ? `${gain > 0 ? "+" : "−"}${mark({ ...record.best!.lead, value: Math.abs(gain) }, doc)}` : ""}</td>
                  {showDates ? <td className="small muted">{record.lastDay ? doc.day(record.lastDay, { day: "2-digit", month: "2-digit", year: "2-digit" }) : null}</td> : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 20 20" className="size-4 flex-none" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M10 3v10m0 0-4-4m4 4 4-4M4 16h12" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The printed page: A4 with no page margin at all. The sheet carries its own spacing (export.css), and with no
 * margin there is nowhere for the browser to print its header and footer (URL, date, page number) or a white band.
 */
const PAGE_CSS = "@page { size: A4; margin: 0; }";

/**
 * The export dashboard: pick what goes in, see the document as it will print, and save it as a PDF.
 * Everything shown is what the viewer can already see in the challenge — `listEntries` applied the rules.
 */
export function ExportDocument({ challenge, entries, userId, fontClassName = "", onClose }: {
  challenge: ChallengeDetail; entries: Entry[]; userId: Id;
  /** The fonts class (`fonts.ts`), passed in by the page and the modal. */
  fontClassName?: string;
  /** In the app's modal: a × beside the download button. */
  onClose?: () => void;
}) {
  const doc = useDoc();
  // While the document is on screen its print rules apply (export.css scopes them to `html.xd-doc`).
  useEffect(() => {
    document.documentElement.classList.add("xd-doc");
    return () => document.documentElement.classList.remove("xd-doc");
  }, []);
  const tc = useTranslations("common");
  const [showWhen, setShowWhen] = useState(false);
  const words = { yes: tc("yes"), no: tc("no"), group: doc.t("group") };
  const model = useMemo(() => buildExportModel({ challenge, entries, userId, words }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [challenge, entries, userId]);
  const people = useMemo(() => new Map(model.people.map((person) => [person.key, person])), [model]);

  const available: Record<Section, boolean> = {
    cover: true,
    rules: Boolean(challenge.ruleSections?.length),
    items: !model.sessionMode && model.chapters.length > 0,
    diary: model.diary.length > 0,
    // A workout's best marks, once there is one.
    records: model.sessionMode && model.records.length > 0,
  };
  // Every section that has something goes in; the one choice left is whether entries show their dates.
  const shown = (section: Section) => available[section];

  return (
    <div className={`xd-screen ${fontClassName}`}>
      <style dangerouslySetInnerHTML={{ __html: PAGE_CSS }} />
      <div className="xd-toolbar">
        <div className="xd-toolbar-inner">
          {/* One row: whether entries show their dates, then how to save it. No title or Back link: the browser's Back
              returns to the challenge, like every other page. */}
          <div className="xd-toolbar-row">
            <div className="xd-chips" role="group" aria-label={doc.t("sectionsLabel")}>
              {shown("items") || shown("records") ? (
                // The app's checkbox (a circle that fills and ticks, globals.css), not a toggle chip.
                <label className="xd-check">
                  <input type="checkbox" checked={showWhen} onChange={(event) => setShowWhen(event.target.checked)} />
                  {doc.t("showWhen")}
                </label>
              ) : null}
            </div>
            <div className="flex flex-none items-center gap-3">
              <span className="hidden max-w-[12.5rem] text-right text-xs leading-snug text-[var(--muted)] lg:block">{doc.t("printHint")}</span>
              <StateButton
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-full border border-transparent bg-[var(--main)] px-5 py-1.5 text-sm font-medium text-white shadow-[var(--elevate-1)] transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25"
              >
                <DownloadIcon />
                {doc.t("download")}
              </StateButton>
              {onClose ? (
                <StateButton type="button" onClick={onClose} aria-label={tc("close")} title={tc("close")} className={cx("grid h-10 w-10 flex-none place-items-center rounded-full focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25", modalIconButtonClass)}>
                  <CloseIcon className="h-5 w-5" />
                </StateButton>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      <div className="xd-stage">
        <article className="xd">
          {shown("cover") ? <Cover challenge={challenge} model={model} doc={doc} /> : null}
          {shown("rules") ? <HowItWorks challenge={challenge} doc={doc} /> : null}
          {shown("items") ? <Items model={model} doc={doc} people={people} showWhen={showWhen} running={challenge.status !== "closed"} /> : null}
          {shown("diary") ? (model.sessionMode ? <WorkoutOverview model={model} doc={doc} /> : <Diary model={model} doc={doc} people={people} />) : null}
          {shown("records") ? <Records model={model} doc={doc} showDates={showWhen} /> : null}
        </article>
      </div>
    </div>
  );
}
