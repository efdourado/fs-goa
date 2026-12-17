"use client";

import { StateButton } from "../state-button";

import { useFormatter, useTranslations } from "next-intl";
import { Children, isValidElement, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { comparisonScore, progressChange } from "../../../lib/progress-tracking";
import { coverColors, coverToneOf } from "../catalog-cover";
import { arrangeResultPages, isResultMetric } from "../../../lib/result-presentation";
import { MetricBlock } from "../metrics-view";
import { metricHasData } from "../utils";
import { CatalogTile } from "../catalog-views";
import { firstName, personTone } from "../rating-scale";
import type { Id, Metric } from "../types";
import { Dialog } from "../dialog";
import { AvatarMark, CommentText, cx, ListMoreButton, SearchField } from "../ui";
import { formatRuntime } from "../utils";
import type { DatedStory, GroupStat, ItemScore, RatedStory, Story, StoryInput } from "./model";

/** A small typographic cover — the title is the artwork, tinted like the catalogue's. `bare` drops the title when it is printed beside it. */
export function TitleChip({ title, year, className, bare = false, prominentYear = false }: { title: string; year?: number | null; className?: string; bare?: boolean; prominentYear?: boolean }) {
  return (
    <span className={cx("relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-lg bg-[var(--cover-bg)] p-1.5 text-[var(--cover-ink)]", className)} style={coverColors(coverToneOf(title))}>
      <span aria-hidden="true" className="absolute -bottom-5 -right-5 h-12 w-12 rounded-full border-[8px] border-[var(--cover-deco)]" />
      <span className={cx("relative tracking-[0.08em]", prominentYear ? "text-[10px] font-medium" : "text-[7px]")} style={{ fontFamily: "var(--font-geist-mono), ui-monospace, monospace" }}>{year ?? " "}</span>
      {/* Bare: the title is already written right next to the cover — don't say it twice. */}
      {bare ? null : <span className="relative line-clamp-3 break-words text-[10px] font-light leading-[1.05]">{title}</span>}
    </span>
  );
}

/** A list row as a slim catalogue tile: the item's cover colour, its title and year, and whatever sits at the end. */
function ItemBar({ title, year, end }: { title: string; year?: number | null; end?: ReactNode }) {
  return (
    <span className="relative flex h-11 min-w-0 items-center gap-3 overflow-hidden rounded-xl bg-[var(--cover-bg)] px-3.5 text-[var(--cover-ink)]" style={coverColors(coverToneOf(title))}>
      <span aria-hidden="true" className="pointer-events-none absolute -bottom-6 -right-5 h-12 w-12 rounded-full border-[8px] border-[var(--cover-deco)]" />
      <span className="relative min-w-0 flex-1 truncate text-sm font-light tracking-[-0.01em]">{title}</span>
      {year ? <span className="relative hidden flex-none text-[10px] tracking-[0.08em] sm:block" style={{ fontFamily: "var(--font-geist-mono), ui-monospace, monospace" }}>{year}</span> : null}
      {end ? <span className="relative flex-none rounded-full bg-[var(--paper)] px-2.5 py-1 text-xs tabular-nums text-[var(--ink)]">{end}</span> : null}
    </span>
  );
}

/** One page of the almanac: its name, its one-line headline and the page itself. */
export interface AlmanacPage {
  id: string;
  title: string;
  headline: string;
  /** The body draws the headline itself (the words page puts its search beside it); the screen skips its own. */
  ownHeadline?: boolean;
  /** The headline only repeats the page's first card (its big number), so a story image leaves it out. */
  echoed?: boolean;
  body: ReactNode;
}

/**
 * The card a comment sits in: paper with a hairline, like the page's other cards; a quoted passage inside it is the
 * soft wash. The fade over a long comment ends in the card's own colour (`--card`).
 */
const cardClass = "flex min-w-0 flex-col rounded-[20px] border border-[var(--line)] [--card:var(--paper)] bg-[var(--card)] p-5 sm:p-6 [&_blockquote]:bg-[var(--wash)]";

/** A section's heading, the homepage shelves' own: the page needs no boxes to tell its parts apart. */
const sectionTitleClass = "text-lg font-semibold tracking-[-0.02em]";

/** A section's outline: a hairline on the canvas, no paper fill. */
const outlineClass = "rounded-[20px] border border-[var(--line)] p-5 sm:p-6";

/** A titled, outlined section of a page — a heading, the facts, nothing else. Sections in a row share one height. */
function Block({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={cx("flex min-w-0 flex-col", outlineClass, wide && "[grid-column:1/-1]")} data-story-wide={wide ? "" : undefined}>
      <h4 className={sectionTitleClass}>{title}</h4>
      <div className="mt-4 min-w-0 flex-1">{children}</div>
    </section>
  );
}

const monoFont = { fontFamily: "var(--font-geist-mono), ui-monospace, monospace" };

/**
 * A chapter of a page: one sentence that says what it found (bold where it matters), then the facts. No label over it.
 * With a `bottom`, two chapters side by side share their rows (subgrid): sentence, top part and bottom part each start
 * at the same height in both boxes.
 */
function Chapter({ lead, children, bottom, className, ...rest }: { lead?: ReactNode; children: ReactNode; bottom?: ReactNode; className?: string } & Record<`data-${string}`, string>) {
  return (
    <section className={cx("flex min-w-0 flex-col", bottom !== undefined && "@2xl:row-span-3 @2xl:grid @2xl:grid-rows-subgrid @2xl:gap-y-0", outlineClass, className)} {...rest}>
      {lead ? <p className="mb-5 text-balance text-[22px] font-light leading-[1.22] tracking-[-0.025em] [&_b]:font-medium">{lead}</p> : <span />}
      {/* The parts measure themselves, not the box: a size container can't share its parent's rows. */}
      <div className="@container min-w-0 flex-1">{children}</div>
      {bottom !== undefined ? <div className="@container min-w-0">{bottom}</div> : null}
    </section>
  );
}

/** A field keeps its own units, baseline, and comparison rule. */
function Progression({ row, tone, onOpen }: { row: RecordRow; tone: string; onOpen: () => void }) {
  const t = useTranslations("story.records");
  const nf = useFormatter();
  const latest = row.series.at(-1)!;
  const change = progressChange(row.first, latest, row.rule);
  const fmt = (value: number) => `${nf.number(value, { maximumFractionDigits: 2 })}${row.unit ? ` ${row.unit}` : ""}`;
  const descriptive = row.rule?.direction === "descriptive";
  return <li>
    <StateButton type="button" onClick={onOpen} className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg py-3 text-left text-sm transition-opacity duration-150 hover:opacity-80 active:opacity-70 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/20 motion-reduce:transition-none">
      <span className="min-w-0 flex-1"><span className="block font-medium">{row.workload ? t("workload") : row.label ?? row.item.title}</span>
        {row.workload ? <span className="mt-0.5 block text-xs text-[var(--muted)]">{row.label}</span> : null}
        <span className="mt-0.5 block text-xs text-[var(--muted)]">{row.context ? t("atContext", { field: row.context.label, value: nf.number(row.context.value), unit: row.context.unit }) : t("sessions", { count: row.sessions })}</span>
        {row.rule?.direction === "target" ? <span className="mt-0.5 block text-xs text-[var(--muted)]">{t("comparisonTarget")}: {fmt(row.rule.target!)}</span> : null}
      </span>
      <span className="text-right"><span className="block tabular-nums">{fmt(row.first)} → <strong className="font-medium">{fmt(latest)}</strong></span>
        <span className="mt-0.5 block text-xs tabular-nums" style={{ color: descriptive || change === null || change === 0 ? "var(--muted)" : change > 0 ? tone : "var(--danger)" }}>
          {row.sessions < 2 ? t(row.context ? "firstContext" : "noComparison") : change === null ? t("absoluteChange", { value: nf.number(latest - row.first, { signDisplay: "exceptZero" }) }) : t(descriptive || change === 0 ? "changeSinceStart" : change < 0 ? "declineSinceStart" : "improvementSinceStart", { value: change < 0 && !descriptive ? `${Math.abs(change)}%` : `${change > 0 ? "+" : ""}${change}%` })}
        </span>
      </span>
    </StateButton>
  </li>;
}

type RecordRow = DatedStory["records"][number];
/** How many sessions the exercise's page lists, newest first. */
const RECENT_SESSIONS = 5;

/**
 * One exercise's progress on a page of its own: the best, where it started and the gain up top, the whole
 * line with its record marked, then every session with what changed since the one before.
 */
function RecordDialog({ row, unit, person, tone, onClose }: { row: RecordRow; unit: string; person: string | null; tone: string; onClose: () => void }) {
  const t = useTranslations("story");
  const nf = useFormatter();
  const fmt = (value: number) => nf.number(value, { maximumFractionDigits: 2 });
  const withUnit = (value: number) => `${fmt(value)}${unit ? ` ${unit}` : ""}`;
  // Months are always abbreviated; the year only where it tells something (the period up top, or a history that crosses years).
  const day = (key: string, withYear = false) => nf.dateTime(new Date(`${key}T12:00:00Z`), { day: "numeric", month: "short", ...(withYear ? { year: "numeric" as const } : {}), timeZone: "UTC" });
  const latest = row.series.at(-1)!;
  const gain = progressChange(row.first, latest, row.rule);
  const width = 560;
  const height = 190;
  const pad = { top: 26, right: 18, bottom: 26, left: 18 };
  const low = Math.min(...row.series);
  const high = Math.max(...row.series);
  const span = Math.max(1e-9, high - low);
  const last = row.series.length - 1;
  const x = (index: number) => (last <= 0 ? width / 2 : pad.left + (index * (width - pad.left - pad.right)) / last);
  const y = (value: number) => height - pad.bottom - ((value - low) / span) * (height - pad.top - pad.bottom);
  const line = row.series.map((value, index) => `${x(index)},${y(value)}`).join(" ");
  const bestIndex = row.rule?.direction === "descriptive" ? -1 : row.series.indexOf(row.best);
  const markerIndex = bestIndex < 0 ? last : bestIndex;
  const crossesYears = row.days[0].slice(0, 4) !== row.days[last].slice(0, 4);

  const stats: Array<{ label: string; value: string; note?: string; strong?: boolean }> = [
    { label: t("records.latest"), value: withUnit(latest), note: day(row.days.at(-1)!), strong: true },
    ...(row.series.length > 1 ? [{ label: t("records.previous"), value: withUnit(row.series.at(-2)!), note: day(row.days.at(-2)!) }] : []),
    ...(row.rule?.direction !== "descriptive" ? [{ label: t("records.best"), value: withUnit(row.best), note: day(row.bestDay) }] : []),
    { label: t("records.first"), value: withUnit(row.first), note: day(row.days[0]) },
    { label: t("records.gain"), value: gain === null ? "—" : `${gain > 0 ? "+" : ""}${gain}%` },
    { label: t("records.sessionsLabel"), value: String(row.sessions) },
  ];
  return (
    <Dialog title={`${row.item.title} · ${row.label ?? ""}`} onClose={onClose} wide>
      <div>
        {row.label ? <p className="mb-2 text-sm">{t(row.sessionAggregation === "sum" ? "records.sumPerSession" : row.rule?.direction === "descriptive" ? "records.latestPerSession" : "records.bestPerSession", { fields: row.label })}</p> : null}
        {row.seriesLabel ? <p className="mb-2 text-sm">{row.seriesLabel} {nf.number(row.seriesValue!)}</p> : null}
        {row.context ? <p className="mb-2 text-sm">{t("records.atContext", { field: row.context.label, value: nf.number(row.context.value), unit: row.context.unit })}</p> : null}
        <p className="text-xs text-[var(--muted)]">{[person, `${day(row.days[0], true)} – ${day(row.days[last], true)}`].filter(Boolean).join(" · ")}</p>

        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          {stats.map((stat) => (
            <div key={stat.label} className="min-w-0">
              <dt className="text-[11px] uppercase tracking-[0.08em] text-[var(--muted)]">{stat.label}</dt>
              <dd className="mt-1 truncate text-2xl font-light tracking-[-0.04em] tabular-nums" style={stat.strong ? { color: tone } : undefined}>{stat.value}</dd>
              {stat.note ? <dd className="text-xs text-[var(--muted)]">{stat.note}</dd> : null}
            </div>
          ))}
        </dl>

        <div className="mt-5 rounded-2xl border border-[var(--line)] p-3">
          <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label={t("records.chartAria", { title: row.item.title })}>
            {[0, 0.5, 1].map((step) => (
              <line key={step} x1={pad.left} x2={width - pad.right} y1={y(low + span * step)} y2={y(low + span * step)} stroke="var(--line)" strokeWidth={1} strokeDasharray={step === 0 ? undefined : "3 5"} />
            ))}
            <polyline points={`${x(0)},${height - pad.bottom} ${line} ${x(last)},${height - pad.bottom}`} fill={tone} opacity={0.08} stroke="none" />
            <polyline points={line} fill="none" stroke={tone} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
            {row.series.map((value, index) => (
              <circle key={`${row.days[index]}:${index}`} cx={x(index)} cy={y(value)} r={index === bestIndex ? 5 : 2.8} fill={index === bestIndex ? tone : "var(--paper)"} stroke={tone} strokeWidth={1.6} />
            ))}
            <text x={Math.min(width - 60, Math.max(60, x(markerIndex)))} y={Math.max(13, y(row.series[markerIndex]) - 11)} textAnchor="middle" fontSize={12} fontWeight={600} fill={tone}>{withUnit(row.series[markerIndex])}</text>
            <text x={pad.left} y={height - 7} fontSize={11} fill="var(--muted)">{day(row.days[0])}</text>
            <text x={width - pad.right} y={height - 7} textAnchor="end" fontSize={11} fill="var(--muted)">{day(row.days[last])}</text>
          </svg>
        </div>

        <h3 className="mb-1 mt-6 text-[13px] font-medium">{t("records.history")}</h3>
        <ul className="divide-y divide-[var(--line)]">
          {/* The latest few are what matters day to day; the chart above holds the whole story. */}
          {row.series.map((value, index) => ({ value, index })).reverse().slice(0, RECENT_SESSIONS).map(({ value, index }) => {
            const change = index > 0 ? Number((value - row.series[index - 1]).toFixed(4)) : null;
            const better = index > 0 && comparisonScore(value, row.rule) > comparisonScore(row.series[index - 1], row.rule);
            return (
              <li key={`${row.days[index]}:${index}`} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="w-28 flex-none text-[var(--muted)]">{day(row.days[index], crossesYears)}</span>
                <strong className="flex-1 font-medium tabular-nums">{withUnit(value)}</strong>
                {index === bestIndex ? <span className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ color: tone, background: "color-mix(in oklab, currentColor 12%, transparent)" }}>{t("records.best")}</span> : null}
                <span className={cx("w-16 flex-none text-right text-xs tabular-nums", row.rule?.direction === "descriptive" || change === null || change === 0 ? "text-[var(--muted)]" : better ? "text-[var(--ok)]" : "text-[var(--danger)]")}>
                  {/* Nothing to say (the first session, or no change): nothing shown. */}
                  {change === null || change === 0 ? "" : `${change > 0 ? "+" : "−"}${fmt(Math.abs(change))}`}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}

/** Group by participant, item and explicitly recorded set; every selected field remains visible. */
function RecordsList({ rows, unit, showPerson, ids, limit }: { rows: RecordRow[]; unit: string; showPerson: boolean; ids: Id[]; fmt: (value: number) => string; limit?: number }) {
  const t = useTranslations("story");
  const [open, setOpen] = useState<RecordRow | null>(null);
  const nf = useFormatter();
  const groups = new Map<string, RecordRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.person.id, row.item.id, row.seriesValue]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return <>
    <div className="space-y-4">{[...groups.entries()].slice(0, limit).map(([key, group]) => {
      const first = group[0];
      return <section key={key} className="rounded-xl bg-[var(--wash)] px-4 py-3">
        <h5 className="mb-2 text-sm font-medium">{[first.item.title, showPerson ? first.person.name : null, first.seriesLabel ? `${first.seriesLabel} ${nf.number(first.seriesValue!)}` : null].filter(Boolean).join(" · ")}</h5>
        <ul className="divide-y divide-[var(--line)]">{group.map((row) => <Progression key={`${row.metricKey ?? ""}:${row.context?.value ?? ""}`} row={row} tone={personTone(ids, row.person.id)} onOpen={() => setOpen(row)} />)}</ul>
      </section>;
    })}</div>
    {limit !== undefined && groups.size > limit ? <p className="mt-3 text-xs text-[var(--muted)]">{t("metricsMore", { count: groups.size - limit })}</p> : null}
    {open ? <RecordDialog row={open} unit={open.unit ?? unit} person={showPerson ? firstName(open.person.name) : null} tone={personTone(ids, open.person.id)} onClose={() => setOpen(null)} /> : null}
  </>;
}

/**
 * Expectation against reality for one title, as a track: the hollow dot is the guess, the filled one where
 * it landed, the bar between them the distance — and the difference written plainly at the end.
 */
function Shift({ title, expected, actual, min, max, fmt }: { title: string; expected: number; actual: number; min: number; max: number; fmt: (value: number) => string }) {
  const at = (value: number) => ((value - min) / Math.max(1e-9, max - min)) * 100;
  const up = actual >= expected;
  const tone = up ? "var(--main)" : "var(--main-2)";
  const low = Math.min(expected, actual);
  const high = Math.max(expected, actual);
  return (
    <li>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">{title}</span>
        <span className="flex-none text-xs font-medium tabular-nums" style={{ color: tone }}>{up ? "+" : "−"}{fmt(Math.abs(actual - expected))}</span>
      </div>
      <div className="relative mt-2 h-4">
        <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[var(--line)]" />
        <span className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full" style={{ left: `${at(low)}%`, width: `${at(high) - at(low)}%`, background: tone, opacity: 0.55 }} />
        <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-[var(--paper)]" style={{ left: `${at(expected)}%`, borderColor: "var(--muted)" }} title={fmt(expected)} />
        <span className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${at(actual)}%`, background: tone }} title={fmt(actual)} />
      </div>
      <div className="relative mt-1 h-4 text-[10px] tabular-nums text-[var(--muted)]">
        {/* Two numbers too close to read apart: the rating speaks, the guess is in the dot. */}
        {Math.abs(at(actual) - at(expected)) >= 9 ? <span className="absolute -translate-x-1/2" style={{ left: `${at(expected)}%` }}>{fmt(expected)}</span> : null}
        <span className="absolute -translate-x-1/2 font-medium text-[var(--ink)]" style={{ left: `${at(actual)}%` }}>{fmt(actual)}</span>
      </div>
    </li>
  );
}

function Bar({ value, max, tone, label, figure, strong }: { value: number; max: number; tone?: string; label: ReactNode; figure: string; strong?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm">
      {/* Same-width digits, so a label made of numbers (a year) lines up and reads the same size on every row. */}
      <span className={cx("truncate tabular-nums", strong ? "font-medium" : "font-light")}>{label}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-[var(--wash-strong)]">
        <span className="block h-full rounded-full" style={{ width: `${Math.max(3, (value / Math.max(1e-9, max)) * 100)}%`, background: tone ?? "var(--main)" }} />
      </span>
      <span className="w-10 text-right tabular-nums text-[var(--muted)]">{figure}</span>
    </div>
  );
}

function Avatar({ id, name, ids, size = 7 }: { id: Id; name: string; ids: Id[]; size?: number }) {
  return <span title={name} className="grid flex-none place-items-center rounded-full p-[2px]" style={{ background: personTone(ids, id), width: size * 4, height: size * 4 }}><AvatarMark /></span>;
}

/** One catalogue cover with its caption, as the homepage shelf draws it (nothing to open here). */
/**
 * Titles with their score, drawn like the catalogue's items (a coloured card: title, year, the score in its
 * ring, a caption under it), two to a row once there's room. On a downloaded page (`pageTiles`) it keeps that
 * many and ends with "…" for the rest: the page is a preview, the PDF has everything.
 */
function ScoreShelf({ title, scores, ratingLabel, pageTiles, limit, scrolls = true }: { title: string; scores: ItemScore[]; ratingLabel: (score: ItemScore) => string; pageTiles?: number; limit?: number; scrolls?: boolean }) {
  const [open, setOpen] = useState(false);
  // On screen, Show more opens the rest; a downloaded page keeps `pageTiles` and says "…".
  const onScreen = pageTiles === undefined;
  const shown = !onScreen ? scores.slice(0, pageTiles) : limit !== undefined && !open ? scores.slice(0, limit) : scores;
  const cut = !onScreen && scores.length > shown.length;
  const folded = onScreen && limit !== undefined && scores.length > limit ? scores.length - limit : 0;
  const threes = shown.length > 1 && shown.length % 3 === 0;
  return (
    <section className={cx("min-w-0", outlineClass)} data-score-shelf={title}>
      <div className="mb-4 flex items-baseline gap-2.5">
        <h4 className={sectionTitleClass}>{title}</h4>
        {scrolls ? <span className="text-xs tabular-nums text-[var(--muted)]">{scores.length}</span> : null}
      </div>
      {/* Never an empty cell: three to a row when they come in threes, else two, a lone last one across the row. */}
      <div className={cx("grid gap-3", shown.length > 1 && "@lg:grid-cols-2", threes && "@3xl:grid-cols-3")}>
        {shown.map((score, index) => (
          <CatalogTile
            className={index === shown.length - 1 && shown.length % 2 === 1 && shown.length > 1 ? cx("@lg:col-span-2", threes && "@3xl:col-span-1") : undefined}
            key={score.item.id}
            title={score.item.title}
            year={score.item.year}
            avg={score.average}
            ratingLabel={ratingLabel(score)}
            caption={[score.item.properties?.[0]?.value, score.item.genre, formatRuntime(score.item.runtime)].filter(Boolean).slice(0, 2).join(" · ")}
          />
        ))}
      </div>
      {cut ? <p className="mt-2 text-sm leading-none text-[var(--muted)]" aria-hidden="true">…</p> : null}
      {folded ? <StoryListToggle expanded={open} count={folded} onClick={() => setOpen((value) => !value)} /> : null}
    </section>
  );
}

/** A comment card grows with its words up to this, then folds behind "Show more". */
const COLLAPSED_COMMENT_HEIGHT = 360;
const CHART_PREVIEW_ROWS = 5;
/** A downloaded story is a summary, not the whole page: how much of each long list it keeps. */
const STORY_RECORD_GROUPS = 3;
const STORY_CRITICS_EACH_END = 2;
const STORY_FAVOURITES = 3;
const STORY_PAIRS = 4;
const STORY_COMMON_GROUND = 2;
const RANKING_PREVIEW_ROWS = 5;
const PAGE_QUOTES = 4;
/** A story's comment reads at a glance: about two lines of words, and a caption (who, on what) that fits one line. */
const STORY_QUOTE_CHARS = 110;
const STORY_CAPTION_CHARS = 40;

/**
 * The comments a story image keeps: the ones that read at a glance (short words, a one-line caption) first, the
 * shortest breaking ties, in their own order on the image.
 */
function storyQuotes(quotes: WallQuote[]): WallQuote[] {
  const glance = (quote: WallQuote) => quote.text.length <= STORY_QUOTE_CHARS && quote.caption.length <= STORY_CAPTION_CHARS;
  const picked = new Set([...quotes]
    .sort((a, b) => Number(glance(b)) - Number(glance(a)) || a.text.length - b.text.length)
    .slice(0, PAGE_QUOTES)
    .map((quote) => quote.key));
  return quotes.filter((quote) => picked.has(quote.key));
}

/** The words page's line: on a story image that shows only some of the comments, how many of how many. */
function wordsHeadline(t: ReturnType<typeof useTranslations>, count: number, full: boolean): string {
  return full && count > PAGE_QUOTES
    ? t("pages.words.headlinePicked", { shown: PAGE_QUOTES, count })
    : t("pages.words.headline", { count });
}
/** How many lines the words page shows before "Show all". */
const PREVIEW_QUOTES = 12;

function StoryListToggle({ expanded, count, onClick }: { expanded: boolean; count: number; onClick: () => void }) {
  const t = useTranslations("adminChallenge");
  return (
    <div className="mt-3 border-t border-[var(--line)]">
      <ListMoreButton expanded={expanded} onClick={onClick}>
        {expanded ? t("showLess") : t("showMoreItems", { count })}
      </ListMoreButton>
    </div>
  );
}

/**
 * A list that starts with its first few rows: on screen the rest unfold behind the ranking's "Show more (+N)"; a
 * downloaded image can't unfold, so it says "+N others" instead.
 */
function FoldedList({ rows, preview, full = false, as: List = "ol", className }: {
  rows: ReactNode[];
  preview: number;
  full?: boolean;
  as?: "ol" | "ul";
  className?: string;
}) {
  const t = useTranslations("story");
  const [open, setOpen] = useState(false);
  const hidden = rows.length - preview;
  return (
    <>
      <List className={className}>{open && !full ? rows : rows.slice(0, preview)}</List>
      {hidden > 0 ? (full
        ? <p className="mt-2 text-xs text-[var(--muted)]">{t("metricsMore", { count: hidden })}</p>
        : <StoryListToggle expanded={open} count={hidden} onClick={() => setOpen((value) => !value)} />) : null}
    </>
  );
}

type WallQuote = { key: string; person: { id: Id; name: string }; text: string; about: string; caption: string };

/**
 * The words page: the first dozen lines, then "Show all"; a filter (words, title or person) once there are
 * enough to hunt through. A downloaded page keeps its few, cut to fit.
 */
function QuoteWall({ quotes, full, ids, headline }: { quotes: WallQuote[]; full: boolean; ids: Id[]; headline: string }) {
  const t = useTranslations("story");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [personId, setPersonId] = useState<Id | null>(null);
  const [showAll, setShowAll] = useState(false);
  if (full) {
    // An image holds only what reads at a glance (see `storyQuotes`), never a long one cut off.
    return (
      <Grid>
        {storyQuotes(quotes).map((quote) => (
          <figure key={quote.key} className={cardClass}>
            <CommentText text={quote.text} className="max-h-[11.25rem] overflow-hidden text-lg font-light" />
            <figcaption className="mt-3 flex items-center gap-2 text-xs text-[var(--muted)]"><span title={quote.person.name} className="h-2 w-2 flex-none rounded-full" style={{ background: personTone(ids, quote.person.id) }} /><span className="min-w-0 truncate">{quote.caption}</span></figcaption>
          </figure>
        ))}
      </Grid>
    );
  }
  const people = [...new Map(quotes.map((quote) => [quote.person.id, quote.person])).values()];
  const needle = query.trim().toLocaleLowerCase();
  const filtering = Boolean(needle) || personId !== null;
  const found = quotes.filter((quote) => (personId === null || quote.person.id === personId)
    && (!needle || `${quote.text} ${quote.about} ${quote.person.name}`.toLocaleLowerCase().includes(needle)));
  // A filter shows every match: the cap is only for browsing.
  const shown = filtering || showAll ? found : found.slice(0, PREVIEW_QUOTES);
  // The same two tones as the comment cards: a paper track with a hairline, the chosen one in the soft wash.
  const seg = (active: boolean) => cx(
    "flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs transition",
    active ? "bg-[var(--wash)] font-medium text-[var(--ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]",
  );
  return (
    <div>
      {/* One line where it fits: the headline, then the people filter and the search at the far right. On a phone the
          headline keeps the search beside it and the people filter drops to its own line below. */}
      <div className={cx("flex flex-wrap items-center gap-x-3 gap-y-3", needle ? "mb-3" : "mb-5")}>
        <p className="min-w-0 flex-1 text-balance text-xl font-light leading-snug tracking-[-0.02em] text-[var(--ink)]/85 sm:text-2xl">{headline}</p>
        {quotes.length > PAGE_QUOTES && people.length > 1 ? (
          // On a phone this wrapper takes a full line of its own, last; from `sm` it sits in the row.
          <div className="order-last flex w-full sm:order-none sm:w-auto">
            <div role="group" aria-label={t("quotes.everyone")} className="flex max-w-full gap-0.5 overflow-x-auto rounded-full border border-[var(--line)] bg-[var(--paper)] p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <StateButton type="button" aria-pressed={personId === null} className={seg(personId === null)} onClick={() => setPersonId(null)}>{t("quotes.everyone")}</StateButton>
              {people.map((person) => (
                <StateButton key={person.id} type="button" aria-pressed={personId === person.id} className={seg(personId === person.id)} onClick={() => setPersonId(personId === person.id ? null : person.id)}>
                  <span className="h-2 w-2 flex-none rounded-full" style={{ background: personTone(ids, person.id) }} />{firstName(person.name)}
                </StateButton>
              ))}
            </div>
          </div>
        ) : null}
        {quotes.length > PAGE_QUOTES ? (
          <SearchField open={searching} onOpenChange={setSearching} keepWhileFiltering openClassName="w-[min(18rem,52vw)]" value={query} onChange={setQuery} placeholder={t("quotes.filter")} />
        ) : null}
      </div>
      {/* How many matched, only for typed words: picking a person needs no count. */}
      {needle ? <p className="mb-5 text-xs tabular-nums text-[var(--muted)] sm:text-right">{t("quotes.found", { count: found.length, total: quotes.length })}</p> : null}
      {filtering && !found.length ? <p className="py-10 text-center text-sm font-light text-[var(--muted)]">{t("quotes.none")}</p> : null}
      <Grid>
        {shown.map((quote) => (
          <figure key={quote.key} className={cardClass}>
            <ExpandableComment text={quote.text} />
            <figcaption className="mt-auto flex pt-3 items-center gap-2 text-xs text-[var(--muted)]"><span title={quote.person.name} className="h-2 w-2 flex-none rounded-full" style={{ background: personTone(ids, quote.person.id) }} />{quote.caption}</figcaption>
          </figure>
        ))}
      </Grid>
      {!filtering && found.length > PREVIEW_QUOTES ? (
        <StoryListToggle expanded={showAll} count={found.length - PREVIEW_QUOTES} onClick={() => setShowAll((value) => !value)} />
      ) : null}
    </div>
  );
}

/** A steady-height comment card that opens in place only when its words need the room. */
function ExpandableComment({ text }: { text: string }) {
  const t = useTranslations("story");
  const contentId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [contentHeight, setContentHeight] = useState(COLLAPSED_COMMENT_HEIGHT);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const measure = () => setContentHeight(Math.ceil(content.scrollHeight));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [text]);

  const overflows = contentHeight > COLLAPSED_COMMENT_HEIGHT;
  return (
    <div className="relative" data-collapsible-comment="true">
      <div
        id={contentId}
        className="overflow-hidden transition-[max-height] duration-300 ease-out motion-reduce:transition-none"
        style={{
          maxHeight: expanded ? contentHeight : COLLAPSED_COMMENT_HEIGHT,
        }}
      >
        {/* flow-root: a quote's top margin stays inside, so the measured height is the height drawn. */}
        <div ref={contentRef} className="flow-root">
          <CommentText text={text} className="text-lg font-light" />
        </div>
      </div>
      {overflows ? (
        <div className={cx(
          "flex justify-end",
          expanded ? "mt-3" : "absolute inset-x-0 bottom-0 h-20 items-end bg-gradient-to-t from-[var(--card,var(--paper))] from-35% to-transparent",
        )}>
          {/* Just "…" on the right, folded or not (the words are read out); a full finger-sized target around it. */}
          <StateButton
            type="button"
            aria-controls={contentId}
            aria-expanded={expanded}
            aria-label={expanded ? t("showLess") : t("showMoreComment")}
            onClick={() => setExpanded((value) => !value)}
            className="-my-2 -mr-3 grid min-h-11 min-w-11 cursor-pointer place-items-center rounded-full text-lg font-light leading-6 text-[var(--ink)] transition hover:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--main)]"
          >
            …
          </StateButton>
        </div>
      ) : null}
    </div>
  );
}

// Two columns at most, decided by the page's own width (a screen, or a downloaded page) — and a lone last section
// takes the whole row instead of sitting next to a hole.

/** Whether a section spans the whole row: a `wide` Block, or anything that asks for `[grid-column:1/-1]`. */
function isWide(node: ReactNode): boolean {
  if (!isValidElement<{ wide?: boolean; className?: string }>(node)) return false;
  return node.props.wide === true || String(node.props.className ?? "").includes("grid-column:1/-1");
}

/**
 * Two columns from `@2xl`, and never an empty cell: between full-width sections, a section left alone in its row
 * (an odd one out) takes the whole row.
 */
/** `stack`: on a story image these cards always go one under another (each reads at full width), never side by side. */
function Grid({ children, stack = false }: { children: ReactNode; stack?: boolean }) {
  const nodes = Children.toArray(children);
  const lone = new Set<number>();
  let run: number[] = [];
  const close = () => { if (run.length % 2 === 1) lone.add(run[run.length - 1]); run = []; };
  nodes.forEach((node, index) => { if (isWide(node)) close(); else run.push(index); });
  close();
  return (
    // `data-story-grid`: a downloaded story lays these cards out itself (all stacked, or some side by side), see pages.tsx.
    <div className="grid gap-4 @2xl:grid-cols-2" data-story-grid="" data-story-stack={stack ? "" : undefined}>
      {nodes.map((node, index) => (lone.has(index) ? <div key={index} className="grid min-w-0 @2xl:[grid-column:1/-1]">{node}</div> : node))}
    </div>
  );
}

/**
 * Every page the almanac has for this story — only the ones its data can fill. `full` is a downloaded
 * page: long lists stay at their preview length to fit on the image.
 */
export function useAlmanacPages(story: Story, input: StoryInput, metrics: Metric[], full = false, manage = false): AlmanacPage[] {
  const t = useTranslations("story");
  const nf = useFormatter();
  const [rankingExpanded, setRankingExpanded] = useState(false);
  const [genresExpanded, setGenresExpanded] = useState(false);
  const showAll = !full && rankingExpanded;
  const fmt = (value: number) => nf.number(value, { maximumFractionDigits: 1 });
  // The ranking's number is the Goa score, to two places: 4.74 and 4.72 are why it exists, and both read 4.7.
  const fmtScore = (value: number) => nf.number(value, { maximumFractionDigits: 2 });
  const day = (key: string) => nf.dateTime(new Date(`${key}T12:00:00Z`), { day: "numeric", month: "short", timeZone: "UTC" });
  const ids = input.people.map((person) => person.id);
  const noun = (count: number) => t(`noun.${input.noun}`, { count });
  const pages: AlmanacPage[] = [];
  const metricsPage: AlmanacPage[] = metrics
    .filter((metric) => isResultMetric(metric) && metric.visibleInResults !== false && (input.resultsClosed || metric.visibleDuring !== false) && metricHasData(metric as unknown as Record<string, unknown>))
    .map((metric) => ({ id: `metric-${metric.id}`, title: metric.label, headline: metric.label, ownHeadline: true,
      body: <div className="mx-auto max-w-3xl"><MetricBlock metric={metric} /></div> }));
  const present = (rows: AlmanacPage[]) => manage ? rows : arrangeResultPages(rows, input.resultPresentation);

  if (story.kind === "rated") {
    const s: RatedStory = story;
    const scaleSpan = input.scale.max - input.scale.min;
    const statBars = (stats: GroupStat[]) => (
      <div className="space-y-3">
        {/* The name and its number on one line, the bar under both. */}
        {stats.map((stat, index) => {
          const lead = index === 0 && stat.count >= 2;
          return (
            <div key={stat.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 text-sm">
              <span className={cx("truncate", lead ? "font-medium" : "font-light")}>{stat.key} <span className="text-xs font-light text-[var(--muted)]">· {stat.count}</span></span>
              <span className="tabular-nums text-[var(--muted)]">{fmt(stat.average)}</span>
              <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-[var(--wash-strong)]">
                <span className="block h-full rounded-full" style={{ width: `${Math.max(3, ((stat.average - input.scale.min) / Math.max(1e-9, scaleSpan)) * 100)}%`, background: lead ? "var(--ink)" : "var(--muted)" }} />
              </span>
            </div>
          );
        })}
      </div>
    );
    const compactPodium = s.ranking.slice(0, 3);
    const compactPodiumLayout = [1, 0, 2].flatMap((index) => compactPodium[index] ? [{ score: compactPodium[index], place: index + 1 }] : []);
    const fullPodium = s.ranking.slice(0, 5);
    const fullPodiumLayout = [3, 1, 0, 2, 4].flatMap((index) => fullPodium[index] ? [{ score: fullPodium[index], place: index + 1 }] : []);
    const compactRest = s.ranking.slice(3);
    const fullRest = s.ranking.slice(5);
    // Always one line per year, never merged into ranges; a long list starts short and unfolds like the others.
    const yearGroups = s.years;
    const displayedGenres = !full && genresExpanded ? s.genres : s.genres.slice(0, CHART_PREVIEW_ROWS);
    // The best year is the tallest column: the highest average (a tie goes to the year with more titles).
    const bestYearKey = [...yearGroups].sort((a, b) => b.average - a.average || b.count - a.count)[0]?.key;
    const rankDigits = String(s.ranking.length).length;
    const propertyLabel = (label: string) => (t.has(`property.labels.${label}`) ? t(`property.labels.${label}`) : label);
    const renderPodium = (layout: typeof fullPodiumLayout, mode: "compact" | "full", className: string) => (
      <div
        className={cx("items-end gap-2 sm:gap-3", className)}
        data-podium-mode={mode}
        data-podium-size={layout.length}
        style={{ gridTemplateColumns: `repeat(${layout.length}, minmax(0, 1fr))` }}
      >
        {layout.map(({ score, place }) => (
          <div key={score.item.id} className="flex min-w-0 flex-col items-center" data-podium-place={place}>
            {/* The cover carries the title, like a catalogue card, its place on its top edge, in line with the title; the step under it carries the score. */}
            <span className="relative w-full">
              <span
                className="relative flex h-32 w-full flex-col overflow-hidden rounded-[14px] bg-[var(--cover-bg)] p-2.5 pt-4 text-[var(--cover-ink)] sm:h-36 sm:p-3 sm:pt-5"
                style={coverColors(coverToneOf(score.item.title))}
              >
                <span aria-hidden="true" className="absolute -bottom-5 -right-5 h-14 w-14 rounded-full border-[9px] border-[var(--cover-deco)]" />
                <span className="relative line-clamp-3 break-words text-xs leading-[1.15] tracking-[-0.01em] sm:text-[15px]">{score.item.title}</span>
                <span className="relative mt-auto text-[10px] opacity-70" style={monoFont}>{score.item.year ?? "\u00a0"}</span>
              </span>
              <span className="absolute -top-3 left-2.5 grid h-6 w-6 place-items-center rounded-full bg-[var(--ink)] text-[11px] font-semibold text-[var(--paper)] sm:-top-3.5 sm:left-3 sm:h-7 sm:w-7 sm:text-xs">{place}</span>
            </span>
            <div className={cx(
              "mt-2 grid w-full place-items-start justify-center rounded-t-xl rounded-b-[4px] bg-[var(--wash)] pt-2.5",
              place === 1 ? "h-28" : place === 2 ? "h-[5.5rem]" : place === 3 ? "h-[4.5rem]" : place === 4 ? "h-14" : "h-12",
            )}>
              <span className="text-xl font-light tabular-nums leading-none tracking-[-0.03em] sm:text-[26px]">{fmtScore(score.score)}</span>
            </div>
          </div>
        ))}
      </div>
    );
    const renderRest = (rows: typeof compactRest, startAt: number, mode: "compact" | "full", className: string) => (
      <div className={className} data-ranking-mode={mode}>
        <ol className="space-y-2.5">
          {(showAll ? rows : rows.slice(0, RANKING_PREVIEW_ROWS)).map((score, index) => {
            const rank = String(index + startAt).padStart(rankDigits, "0");
            return (
              <li key={score.item.id} className="grid items-baseline gap-2 text-xs" style={{ gridTemplateColumns: `max(1.5rem, ${rankDigits}ch) minmax(0, 1fr) auto` }} data-rank={rank}>
                <span className="tabular-nums text-[var(--muted)]">{rank}</span>
                <span className="truncate text-sm">{score.item.title}</span>
                <span className="tabular-nums text-[var(--muted)]">{fmtScore(score.score)}</span>
              </li>
            );
          })}
        </ol>
        {/* Only on screen: a downloaded page never lists the rest. */}
        {rows.length > RANKING_PREVIEW_ROWS ? (
          <StoryListToggle expanded={rankingExpanded} count={rows.length - RANKING_PREVIEW_ROWS} onClick={() => setRankingExpanded((value) => !value)} />
        ) : null}
      </div>
    );
    const genresChart = s.genres.length ? (
      <div className="min-w-0">
        <div data-horizontal-chart="genres" data-chart-rows={displayedGenres.length}>{statBars(displayedGenres)}</div>
        {/* A downloaded image says only that there's more. */}
        {full && s.genres.length > CHART_PREVIEW_ROWS ? <p className="mt-2 text-sm leading-none text-[var(--muted)]" aria-hidden="true">…</p> : null}
        {!full && s.genres.length > CHART_PREVIEW_ROWS ? (
          <StoryListToggle expanded={genresExpanded} count={s.genres.length - CHART_PREVIEW_ROWS} onClick={() => setGenresExpanded((value) => !value)} />
        ) : null}
      </div>
    ) : null;
    const yearsChart = yearGroups.length ? (
      <div className="min-w-0">
        {/* A column per release year, oldest first, as tall as its average; the best year in ink. Columns grow up to
            a width and sit centred; enough of them fill the chart edge to edge. Crowded: only the first, best and last are named. */}
        <div className="flex h-40 items-end justify-center gap-1.5 sm:gap-2" data-vertical-chart="years" data-chart-columns={yearGroups.length}>
          {yearGroups.map((year, index) => {
            const best = year.key === bestYearKey;
            const named = yearGroups.length <= 8 || index === 0 || index === yearGroups.length - 1 || best;
            return (
              <div
                key={year.key}
                className="flex h-full min-w-0 max-w-[4.5rem] flex-1 flex-col items-center gap-2"
                title={t("genresYears.tooltip", { things: noun(year.count), year: year.key, average: fmt(year.average) })}
              >
                <span className="relative w-full flex-1">
                  <span className={cx("absolute inset-x-0 bottom-0 rounded-t-lg rounded-b-[3px]", best ? "bg-[var(--ink)]" : "bg-[var(--wash-strong)]")} style={{ height: `${Math.max(6, ((year.average - input.scale.min) / scaleSpan) * 85)}%` }}>
                    {best ? <span className="absolute inset-x-0 -top-5 text-center text-xs tabular-nums leading-none">{fmt(year.average)}</span> : null}
                  </span>
                </span>
                <span className={cx("h-3.5 text-xs tabular-nums leading-none", best ? "font-medium text-[var(--ink)]" : "text-[var(--muted)]", !named && "invisible")}>{yearGroups.length <= 8 ? year.key : `’${year.key.slice(-2)}`}</span>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-[var(--muted)]">{t("genresYears.note", { first: yearGroups[0].key, last: yearGroups.at(-1)!.key })}</p>
      </div>
    ) : null;
    const bold = (chunks: ReactNode) => <b>{chunks}</b>;
    // Genres and years are one chapter: one sentence for each finding, the genres first and the years under them.
    const genresYears = genresChart || yearsChart ? (
      <Chapter
        lead={<>
          {s.genres.length ? t.rich("genresYears.genre", { genre: s.genres[0].key, value: fmt(s.genres[0].average), b: bold }) : null}
          {s.genres.length && yearGroups.length ? " " : null}
          {yearGroups.length ? t.rich("genresYears.year", { year: bestYearKey!, b: bold }) : null}
        </>}
        bottom={genresChart && yearsChart ? <div className="mt-5 border-t border-[var(--line)] pt-5">{yearsChart}</div> : null}
        data-chart-pair="genres-years"
      >
        {genresChart ?? yearsChart}
      </Chapter>
    ) : null;
    // The podium and, right under it, the rest of the ranking: one chapter, no second heading. Beside genres and years
    // on a wide screen, so it measures its own box: top three when half a page, top five only once the box is wide.
    const podiumChapter = (
      <Chapter
        lead={t.rich("pages.rankings.lead", { title: s.ranking[0].item.title, value: fmtScore(s.ranking[0].score), b: bold })}
        bottom={!full && compactRest.length ? (
          <div className={cx("mt-5 border-t border-[var(--line)] pt-5", fullRest.length === 0 && "@2xl:hidden")} data-ranking-rest="inline">
            {renderRest(compactRest, 4, "compact", "@2xl:hidden")}
            {fullRest.length ? renderRest(fullRest, 6, "full", "hidden @2xl:block") : null}
          </div>
        ) : null}
        data-ranking-layout="podium-with-rest"
      >
        {full ? renderPodium(compactPodiumLayout, "compact", "grid") : <>
          {renderPodium(compactPodiumLayout, "compact", "grid @2xl:hidden")}
          {renderPodium(fullPodiumLayout, "full", "hidden @2xl:grid")}
        </>}
      </Chapter>
    );

    pages.push({
      id: "rankings",
      title: t("pages.rankings.title"),
      // The line over the page sums up every chart on it; who won is said inside the podium.
      headline: `${[
        noun(s.ranking.length),
        s.genres.length ? t("pages.rankings.genres", { count: s.genres.length }) : null,
        yearGroups.length ? t("pages.rankings.years", { first: yearGroups[0].key, last: yearGroups.at(-1)!.key }) : null,
      ].filter(Boolean).join(", ")}.`,
      // A downloaded story is one screen: the top three on the podium and, right below, genres and years.
      body: full ? (
        <div className="flex flex-col gap-4">{podiumChapter}{genresYears}</div>
      ) : (
        <Grid>
          {podiumChapter}
          {genresYears}
          {/* A form with several ratings (food, ambience, value): who leads each one, after genres and years. */}
          {s.dimensions.map(({ dimension, ranking }) => (
            <Chapter key={dimension.id} lead={t.rich("dimension.lead", { label: dimension.label, title: ranking[0].item.title, b: bold })}>
              <FoldedList className="space-y-2" preview={3} rows={ranking.map((row, index) => (
                <li key={row.item.id}><Bar label={<><span className="mr-1.5 tabular-nums text-[var(--muted)]">{index + 1}</span>{row.item.title}</>} value={row.average - dimension.min} max={dimension.max - dimension.min} strong={index === 0} figure={fmt(row.average)} tone={index === 0 ? "var(--ink)" : "var(--muted)"} /></li>
              ))} />
            </Chapter>
          ))}
        </Grid>
      ),
    });

    if (s.duo) {
      const d = s.duo;
      const toneA = personTone(ids, d.a.id);
      const toneB = personTone(ids, d.b.id);
      const nameA = firstName(d.a.name);
      const nameB = firstName(d.b.name);
      const titleRows = (rows: typeof d.met, lead: "a" | "b" | null) => (
        <FoldedList as="ul" className="space-y-2 text-sm" preview={5} full={full} rows={rows.map((row) => (
            <li key={row.item.id}>
              <ItemBar title={row.item.title} year={row.item.year} end={<>
                <span className={lead === "b" ? "text-[var(--muted)]" : "font-medium"} style={lead === "a" ? { color: toneA } : undefined}>{fmt(row.a)}</span>
                <span className="text-[var(--muted)]"> · </span>
                <span className={lead === "a" ? "text-[var(--muted)]" : "font-medium"} style={lead === "b" ? { color: toneB } : undefined}>{fmt(row.b)}</span>
              </>} />
            </li>
          ))} />
      );
      const argumentQuotes = d.argument ? s.quotes.filter((quote) => quote.item.id === d.argument!.item.id) : [];
      const span = Math.max(1e-9, input.scale.max - input.scale.min);
      pages.push({
        id: "duo",
        title: t("duo.title"),
        headline: t("duo.mix.line", { total: d.met.length + d.aBrought.length + d.bBrought.length + d.between, things: noun(d.met.length + d.aBrought.length + d.bBrought.length + d.between), met: d.met.length, a: nameA, aCount: d.aBrought.length, b: nameB, bCount: d.bBrought.length }),
        body: (
          <Grid>
            <Block title={t("duo.mix.title")} wide>
              <div className="flex h-4 w-full overflow-hidden rounded-full">
                {[
                  { count: d.aBrought.length, color: toneA },
                  { count: d.met.length, color: "var(--ink)" },
                  { count: d.between, color: "var(--wash-strong)" },
                  { count: d.bBrought.length, color: toneB },
                ].filter((part) => part.count > 0).map((part, index) => (
                  <span key={index} style={{ flexGrow: part.count, background: part.color }} className="h-full border-r-2 border-[var(--paper)] last:border-r-0" />
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: toneA }} />{t("duo.mix.brought", { name: nameA, count: d.aBrought.length })}</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[var(--ink)]" />{t("duo.mix.met", { count: d.met.length })}</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: toneB }} />{t("duo.mix.brought", { name: nameB, count: d.bBrought.length })}</span>
              </div>
              <p className="mt-3 text-xs text-[var(--muted)]">{t("duo.mix.note", { between: d.between })}</p>
            </Block>
            {d.sharedFavourite ? (
              <Block title={t("duo.loved")}>
                <CatalogTile title={d.sharedFavourite.item.title} year={d.sharedFavourite.item.year} avg={(d.sharedFavourite.a + d.sharedFavourite.b) / 2} ratingLabel={fmt((d.sharedFavourite.a + d.sharedFavourite.b) / 2)} caption="" />
                <p className="mt-2.5 px-1 text-sm"><span style={{ color: toneA }}>{nameA} {fmt(d.sharedFavourite.a)}</span> <span className="text-[var(--muted)]">·</span> <span style={{ color: toneB }}>{nameB} {fmt(d.sharedFavourite.b)}</span></p>
              </Block>
            ) : null}
            {d.argument ? (
              <Block title={t("duo.argument")}>
                <CatalogTile title={d.argument.item.title} year={d.argument.item.year} avg={(d.argument.a + d.argument.b) / 2} ratingLabel={fmt((d.argument.a + d.argument.b) / 2)} caption="" />
                <p className="mt-2.5 px-1 text-sm"><span style={{ color: toneA }}>{nameA} {fmt(d.argument.a)}</span> <span className="text-[var(--muted)]">·</span> <span style={{ color: toneB }}>{nameB} {fmt(d.argument.b)}</span></p>
                {argumentQuotes.length ? (
                  <div className="mt-4 space-y-2">
                    {argumentQuotes.map((quote) => (
                      <figure key={quote.person.id} className="border-l-2 pl-3" style={{ borderColor: personTone(ids, quote.person.id) }}>
                        <CommentText text={quote.text} className="text-sm font-light" />
                        <figcaption className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--muted)]"><Avatar id={quote.person.id} name={quote.person.name} ids={ids} size={4} />{firstName(quote.person.name)}</figcaption>
                      </figure>
                    ))}
                  </div>
                ) : null}
              </Block>
            ) : null}
            <Block title={t("duo.scale")}>
              <div className="flex items-end gap-8">
                <div><p className="text-4xl font-light tabular-nums tracking-[-0.04em]" style={{ color: toneA }}>{fmt(d.aAverage)}</p><p className="text-xs text-[var(--muted)]">{nameA}</p></div>
                <div><p className="text-4xl font-light tabular-nums tracking-[-0.04em]" style={{ color: toneB }}>{fmt(d.bAverage)}</p><p className="text-xs text-[var(--muted)]">{nameB}</p></div>
              </div>
              <p className="mt-3 text-sm">{Math.abs(d.aAverage - d.bAverage) < 0.2 ? t("duo.sameScale") : t("duo.higher", { name: d.aAverage > d.bAverage ? nameA : nameB, gap: fmt(Math.abs(d.aAverage - d.bAverage)) })}</p>
            </Block>
          </Grid>
        ),
      });
      pages.push({
        id: "brought",
        title: t("duo.broughtTitle"),
        headline: t("duo.broughtHeadline", { a: nameA, b: nameB }),
        body: (
          <Grid>
            {d.met.length ? <Block title={t("duo.met")}>{titleRows(d.met, null)}</Block> : null}
            {d.aBrought.length ? <Block title={t("duo.brought", { name: nameA })}>{titleRows(d.aBrought, "a")}</Block> : null}
            {d.bBrought.length ? <Block title={t("duo.brought", { name: nameB })}>{titleRows(d.bBrought, "b")}</Block> : null}
            {d.leanings.length ? (
              <Block title={t("duo.leanings")}>
                <div className="mb-2 flex justify-between text-xs"><span style={{ color: toneA }}>{nameA}</span><span style={{ color: toneB }}>{nameB}</span></div>
                <ul className="space-y-2">
                  {d.leanings.map((row) => (
                    <li key={row.genre} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
                      <span className="flex h-2 justify-end overflow-hidden rounded-full bg-[var(--wash-strong)]"><span className="h-full rounded-full" style={{ width: `${((row.a - input.scale.min) / span) * 100}%`, background: toneA }} /></span>
                      <span className="w-24 truncate text-center text-xs">{row.genre} <span className="text-[var(--muted)]">· {row.count}</span></span>
                      <span className="flex h-2 overflow-hidden rounded-full bg-[var(--wash-strong)]"><span className="h-full rounded-full" style={{ width: `${((row.b - input.scale.min) / span) * 100}%`, background: toneB }} /></span>
                    </li>
                  ))}
                </ul>
              </Block>
            ) : null}
          </Grid>
        ),
      });
    } else if (s.solo) {
      const o = s.solo;
      const tallest = Math.max(1, ...o.distribution.map((row) => row.count));
      const tone = personTone(ids, o.person.id);
      const ratingFor = (score: ItemScore) => t("solo.ratingAria", { title: score.item.title, value: fmt(score.average) });
      pages.push({
        id: "solo",
        title: t("solo.title"),
        headline: t("solo.headline", { value: fmt(o.average), count: o.perfect.length }),
        body: (
          <Grid>
            <Block title={t("solo.scale")} wide>
              <div className="flex h-32 items-end gap-1.5">
                {o.distribution.map((row) => (
                  <div key={row.value} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                    <span className="text-[10px] tabular-nums text-[var(--muted)]">{row.count || ""}</span>
                    <span className="w-full rounded-t" style={{ height: `${Math.max(2, (row.count / tallest) * 88)}px`, background: row.count ? tone : "var(--wash-strong)", opacity: row.count ? 0.4 + 0.6 * (row.count / tallest) : 1 }} />
                    <span className="text-[10px] tabular-nums">{fmt(row.value)}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-sm">{t("solo.average", { value: fmt(o.average) })}</p>
            </Block>
            {o.perfect.length || o.lowest.length ? (
              // The perfect scores, then the lowest under them.
              <div className="grid min-w-0 gap-4 [grid-column:1/-1]">
                {o.perfect.length ? <ScoreShelf title={t("solo.perfect")} scores={o.perfect} limit={6} pageTiles={full ? 4 : undefined} ratingLabel={ratingFor} /> : null}
                {o.lowest.length ? <ScoreShelf title={t("solo.lowest", { count: o.lowest.length })} scores={o.lowest} pageTiles={full ? 2 : undefined} scrolls={false} ratingLabel={ratingFor} /> : null}
              </div>
            ) : null}
            {o.instincts ? (
              <Block title={t("solo.instincts")}>
                <p className="text-4xl font-light tabular-nums tracking-[-0.04em]">±{fmt(o.instincts.miss)}</p>
                <p className="mt-2 text-sm">{t("solo.instinctsLine", { close: o.instincts.close, total: o.instincts.total })}</p>
              </Block>
            ) : null}
          </Grid>
        ),
      });
    } else if (s.critics.length || s.pairs.length) {
      // Generous first, toughest last. A story keeps both ends and folds the middle into "…".
      const critics = [...s.critics].reverse();
      const criticsCut = full && critics.length > STORY_CRITICS_EACH_END * 2 + 1;
      const criticRows = criticsCut ? [...critics.slice(0, STORY_CRITICS_EACH_END), null, ...critics.slice(-STORY_CRITICS_EACH_END)] : critics;
      const favourites = [...Map.groupBy(s.critics.filter((critic) => critic.favourite), (critic) => critic.favourite!.item.id).values()];
      const shownFavourites = full ? favourites.slice(0, STORY_FAVOURITES) : favourites;
      const shownPairs = s.pairs.slice(0, full ? STORY_PAIRS : 6);
      const shownCommon = full ? s.commonGround.slice(0, STORY_COMMON_GROUND) : s.commonGround;
      pages.push({
        id: "people",
        title: t("pages.people.title"),
        headline: s.commonGround[0]
          ? t("common.title", { a: firstName(s.commonGround[0].a.name), b: firstName(s.commonGround[0].b.name), genre: s.commonGround[0].genre })
          : s.pairs[0]
            ? t("pairs.title", { a: firstName(s.pairs[0].a.name), b: firstName(s.pairs[0].b.name), agreement: s.pairs[0].agreement })
            : t("critics.title", { name: firstName(s.critics[0].person.name), value: fmt(s.critics[0].average) }),
        body: (
          <Grid>
            {s.critics.length ? (
              <Block title={t("critics.title", { name: firstName(s.critics[0].person.name), value: fmt(s.critics[0].average) })}>
                <ul className="space-y-2.5">
                  {criticRows.map((critic) => critic === null ? (
                    <li key="fold" className="pl-10 text-sm leading-none text-[var(--muted)]" aria-hidden="true">…</li>
                  ) : (
                    <li key={critic.person.id} className="flex items-center gap-3 text-sm">
                      <Avatar id={critic.person.id} name={critic.person.name} ids={ids} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{firstName(critic.person.name)}{critic === critics[0] ? <span className="text-[var(--muted)]"> · {t("critics.generous")}</span> : critic === critics.at(-1) ? <span className="text-[var(--muted)]"> · {t("critics.tough")}</span> : null}</span>
                        {/* A story is a glance: the name and the number, the details stay on the page. */}
                        {full ? null : <span className="block truncate text-xs text-[var(--muted)]">{t("critics.detail", { top: critic.top, favourite: critic.favourite?.item.title ?? "—" })}</span>}
                      </span>
                      <strong className="font-medium tabular-nums">{fmt(critic.average)}</strong>
                    </li>
                  ))}
                </ul>
              </Block>
            ) : null}
            {s.critics.length ? (
              <Block title={t("favourites.eyebrow")}>
                <ul className="space-y-3">
                  {/* One tile per title, with everyone whose #1 it is under it. */}
                  {shownFavourites.map((group) => (
                    <li key={group[0].favourite!.item.id}>
                      <CatalogTile title={group[0].favourite!.item.title} year={group[0].favourite!.item.year} ratingLabel="" caption="" />
                      <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs">
                        {group.map((critic) => (
                          <span key={critic.person.id} className="flex items-center gap-1"><Avatar id={critic.person.id} name={critic.person.name} ids={ids} size={4} />{firstName(critic.person.name)}</span>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
                {favourites.length > shownFavourites.length ? <p className="mt-2 text-xs text-[var(--muted)]">{t("metricsMore", { count: favourites.length - shownFavourites.length })}</p> : null}
              </Block>
            ) : null}
            {s.pairs.length ? (
              <Block title={t("pairs.eyebrow")}>
                <ul className="space-y-2">
                  {shownPairs.map((pair, index) => (
                    <li key={`${pair.a.id}-${pair.b.id}`}>
                      <Bar label={<span className="flex items-center gap-1.5"><span className="flex -space-x-1.5"><Avatar id={pair.a.id} name={pair.a.name} ids={ids} size={6} /><Avatar id={pair.b.id} name={pair.b.name} ids={ids} size={6} /></span><span className="truncate">{firstName(pair.a.name)} & {firstName(pair.b.name)}</span></span>} value={pair.agreement} max={100} figure={`${pair.agreement}%`} strong={index === 0} tone={index === 0 ? "var(--tag-blue)" : "var(--main-line)"} />
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-[var(--muted)]">{t("pairs.note", { count: s.pairs.length })}</p>
              </Block>
            ) : null}
            {s.commonGround.length ? (
              <Block title={t("common.eyebrow")}>
                <ul className="space-y-3 text-sm">
                  {shownCommon.map((row) => (
                    <li key={`${row.a.id}-${row.b.id}`} className="flex items-start gap-3">
                      <span className="flex -space-x-2"><Avatar id={row.a.id} name={row.a.name} ids={ids} /><Avatar id={row.b.id} name={row.b.name} ids={ids} /></span>
                      <span className="leading-snug">{t("common.line", { a: firstName(row.a.name), b: firstName(row.b.name), agreement: row.agreement, genre: row.genre, aValue: fmt(row.aAverage), bValue: fmt(row.bAverage) })}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-[var(--muted)]">{t("common.hint")}</p>
              </Block>
            ) : null}
          </Grid>
        ),
      });
    }

    if (s.totals.minutes || s.properties.length || s.surprises.length) {
      pages.push({
        id: "details",
        title: t("pages.details.title"),
        headline: s.surprises[0]
          ? t("surprises.title", { title: s.surprises[0].item.title })
          : s.properties[0]
            ? t("pages.details.headlineProperty", { label: propertyLabel(s.properties[0].label), name: s.properties[0].best.key })
            : t(input.people.length === 1 ? "time.titleSolo" : "time.title", { hours: Math.floor((s.totals.minutes ?? 0) / 60), minutes: Math.round((s.totals.minutes ?? 0) % 60) }),
        echoed: !s.surprises.length && !s.properties.length,
        body: (
          // The time each and the guesses against reality read best one under the other on a story.
          <Grid stack>
            {s.totals.minutes ? (() => {
              const minutes = s.totals.minutes;
              const days = Math.floor(minutes / 1440);
              // Something to measure the hours against: whole days, almost a day, more than a working day.
              const scale = days >= 1 ? t("time.days", { count: days }) : minutes >= 1080 ? t("time.almostDay") : minutes >= 480 ? t("time.workday") : null;
              const longestRuntime = s.length?.longest.item.runtime ?? 0;
              return (
                <Chapter>
                  <p className="text-5xl font-light leading-none tracking-[-0.05em] tabular-nums sm:text-[56px]">{t("time.titleSolo", { hours: Math.floor(minutes / 60), minutes: Math.round(minutes % 60) })}</p>
                  {input.people.length > 1 || scale ? (
                    <p className="mt-3 text-balance text-[22px] font-light leading-[1.22] tracking-[-0.025em]">
                      {[input.people.length > 1 ? t("time.each") : null, scale].filter(Boolean).join(" ")}
                    </p>
                  ) : null}
                  {s.length ? (
                    <div className="mt-6 space-y-3">
                      {/* The longest and the shortest, each bar as long as its runtime against the longest. */}
                      {([["longest", s.length.longest], ["shortest", s.length.shortest]] as const).map(([key, row]) => (
                        <div key={key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 text-sm">
                          <span className="truncate"><span className="text-[var(--muted)]">{t(`time.${key}`)} · </span>{row.item.title}</span>
                          <span className="tabular-nums text-[var(--muted)]">{row.item.runtime} min · {fmt(row.average)}</span>
                          <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-[var(--wash-strong)]">
                            <span className="block h-full rounded-full" style={{ width: `${Math.max(3, ((row.item.runtime ?? 0) / Math.max(1, longestRuntime)) * 100)}%`, background: key === "longest" ? "var(--ink)" : "var(--muted)" }} />
                          </span>
                        </div>
                      ))}
                      {s.length.longAverage !== null && s.length.shortAverage !== null ? <p className="pt-1 text-xs text-[var(--muted)]">{t(s.length.longAverage >= s.length.shortAverage ? "time.worthIt" : "time.notWorth", { long: fmt(s.length.longAverage), short: fmt(s.length.shortAverage) })}</p> : null}
                    </div>
                  ) : null}
                </Chapter>
              );
            })() : null}
            {s.properties.map((property) => (
              <Block key={property.label} title={t("property.eyebrow", { label: propertyLabel(property.label) })}>
                <p className="text-3xl font-light tracking-[-0.03em]">{property.best.key}</p>
                <p className="mt-2 text-sm">{t("property.line", { count: property.best.count, things: noun(property.best.count), value: fmt(property.best.average) })}</p>
                <p className="mt-1 text-xs text-[var(--muted)]">{property.best.items.join(" · ")}</p>
                {property.runnerUp ? <p className="mt-2 text-xs text-[var(--muted)]">{t("property.runnerUp", { name: property.runnerUp.key, value: fmt(property.runnerUp.average) })}</p> : null}
              </Block>
            ))}
            {s.surprises.length ? (
              <Block title={t("surprises.eyebrow")}>
                <ul className="space-y-4">
                  {s.surprises.map((row) => <Shift key={row.item.id} title={row.item.title} expected={row.expected} actual={row.actual} min={input.scale.min} max={input.scale.max} fmt={fmt} />)}
                </ul>
                <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted)]">
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-2 border-[var(--muted)]" />{t("surprises.expected")}</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[var(--main)]" />{t("surprises.actual")}</span>
                </p>
              </Block>
            ) : null}
          </Grid>
        ),
      });
    }

    if (s.quotes.length) {
      pages.push({
        id: "words",
        title: t(input.people.length === 1 ? "pages.words.titleSolo" : "pages.words.title"),
        headline: wordsHeadline(t, s.quotes.length, full),
        ownHeadline: true,
        body: (
          <QuoteWall
            headline={wordsHeadline(t, s.quotes.length, full)}
            full={full}
            ids={ids}
            quotes={s.quotes.map((quote) => ({
              key: `${quote.person.id}-${quote.item.id}`,
              person: quote.person,
              text: quote.text,
              about: quote.item.title,
              caption: t("quotes.by", { name: firstName(quote.person.name), title: quote.item.title, value: fmt(quote.value) }),
            }))}
          />
        ),
      });
    }
    return present([...pages, ...metricsPage]);
  }

  if (story.kind === "dated") {
    const s: DatedStory = story;
    const unit = input.counter?.unit || (input.counter?.label ?? "");
    // A workout keeps its rhythm by the week, not the day: the wording follows.
    const wk = s.rhythm === "week" ? "Week" : "";
    const byStreak = [...s.lanes].sort((a, b) => (b.longest?.length ?? 1) - (a.longest?.length ?? 1));
    const byTotal = s.lanes.filter((lane) => lane.total !== null).sort((a, b) => (b.total ?? 0) - (a.total ?? 0));
    const byConsistency = [...s.lanes].sort((a, b) => (b.consistency ?? 0) - (a.consistency ?? 0));
    const weekdayNames = Array.from({ length: 7 }, (_, index) => nf.dateTime(new Date(Date.UTC(2026, 0, 4 + index, 12)), { weekday: "short", timeZone: "UTC" }));
    const comebacks = s.lanes.filter((lane) => lane.comeback).sort((a, b) => b.comeback!.gap - a.comeback!.gap);
    const bests = s.lanes.filter((lane) => lane.best).sort((a, b) => b.best!.value - a.best!.value);

    if (s.lanes.length === 1) {
      const lane = s.lanes[0];
      pages.push({
        id: "streaks",
        title: t("pages.streaks.title"),
        headline: lane.longest ? t(`soloDays.headline${wk}`, { count: lane.longest.length }) : t("streaks.none"),
        body: (
          <Grid>
            <Block title={t("soloDays.numbers")}>
              <dl className="grid grid-cols-3 gap-4">
                {[
                  { value: lane.longest?.length ?? (lane.days.length ? 1 : 0), label: t(`soloDays.longest${wk}`) },
                  { value: lane.current, label: t(`soloDays.current${wk}`) },
                  { value: lane.days.length, label: t("soloDays.days") },
                ].map((row) => (
                  <div key={row.label} className="flex flex-col-reverse"><dt className="text-xs text-[var(--muted)]">{row.label}</dt><dd className="text-4xl font-light tabular-nums tracking-[-0.04em]">{row.value}</dd></div>
                ))}
              </dl>
            </Block>
            <Block title={t("consistency.eyebrow")}>
              <div className="flex items-center gap-5">
                <span className="relative grid h-24 w-24 flex-none place-items-center">
                  <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" aria-hidden="true">
                    <circle cx="18" cy="18" r="15.9" fill="none" stroke="var(--wash-strong)" strokeWidth="2.6" />
                    <circle cx="18" cy="18" r="15.9" fill="none" stroke={personTone(ids, lane.person.id)} strokeWidth="2.6" strokeDasharray={`${lane.consistency ?? 0} 100`} strokeLinecap="round" />
                  </svg>
                  <span className="text-xl font-light tabular-nums">{lane.consistency === null ? null : `${lane.consistency}%`}</span>
                </span>
                <div className="text-sm">{lane.goalProgress ? <>
                  <p>{t(input.consistencyGoal?.count === "days" ? "consistency.goalDays" : "consistency.goal", { target: lane.goalProgress.target, days: lane.goalProgress.periodDays })}</p>
                  {lane.goalProgress.current !== null ? <p>{t(lane.goalProgress.currentMet ? "consistency.currentMet" : "consistency.current", { count: lane.goalProgress.current, target: lane.goalProgress.currentTarget ?? lane.goalProgress.target })}</p> : null}
                  {lane.goalProgress.completed || lane.goalProgress.currentMet ? <p className="mt-1 text-xs text-[var(--muted)]">{t("consistency.completed", { met: lane.goalProgress.met + (lane.goalProgress.currentMet ? 1 : 0), count: lane.goalProgress.completed + (lane.goalProgress.currentMet ? 1 : 0) })}</p> : null}
                </> : <p>{wk ? t("soloDays.consistencyWeek", { value: nf.number(lane.perWeek ?? 0) }) : t("soloDays.consistency", { days: lane.days.length, total: s.totals.days })}</p>}</div>
              </div>
            </Block>
            {comebacks.length ? (
              <Block title={t("comeback.eyebrow")}>
                <p className="text-2xl font-light tracking-[-0.03em]">{t("soloDays.comeback", { gap: comebacks[0].comeback!.gap })}</p>
                <p className="mt-1 text-sm">{t("comeback.line", { day: day(comebacks[0].comeback!.back) })}</p>
                <p className="mt-2 text-xs text-[var(--muted)]">{t("comeback.note")}</p>
              </Block>
            ) : null}
          </Grid>
        ),
      });
    } else pages.push({
      id: "streaks",
      title: t("pages.streaks.title"),
      headline: byStreak[0].longest ? t(`streaks.title${wk}`, { name: firstName(byStreak[0].person.name), count: byStreak[0].longest.length }) : t("streaks.none"),
      body: (
        <Grid>
          <Block title={t("streaks.eyebrow")}>
            <ul className="space-y-2.5">
              {byStreak.map((lane) => (
                <li key={lane.person.id} className="flex items-center gap-3 text-sm">
                  <Avatar id={lane.person.id} name={lane.person.name} ids={ids} />
                  <span className="w-24 flex-none truncate">{firstName(lane.person.name)}</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--wash-strong)]"><span className="block h-full rounded-full" style={{ width: `${Math.max(4, ((lane.longest?.length ?? (lane.days.length ? 1 : 0)) / Math.max(1, byStreak[0].longest?.length ?? 1)) * 100)}%`, background: personTone(ids, lane.person.id) }} /></span>
                  <span className="w-28 flex-none whitespace-nowrap text-right text-xs text-[var(--muted)]">{t("streaks.best", { count: lane.longest?.length ?? (lane.days.length ? 1 : 0) })}{lane.current > 1 ? ` · ${t("streaks.now", { count: lane.current })}` : ""}</span>
                </li>
              ))}
            </ul>
          </Block>
          <Block title={byConsistency[0].consistency === null ? t("consistency.eyebrow") : t(input.consistencyGoal ? "consistency.titleGoal" : `consistency.title${wk}`, { name: firstName(byConsistency[0].person.name), value: byConsistency[0].consistency ?? 0 })}>
            <div className="flex flex-wrap gap-4">
              {byConsistency.map((lane) => (
                <div key={lane.person.id} className="flex flex-col items-center gap-1">
                  <span className="relative grid h-14 w-14 place-items-center">
                    <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" aria-hidden="true">
                      <circle cx="18" cy="18" r="15.9" fill="none" stroke="var(--wash-strong)" strokeWidth="3" />
                      <circle cx="18" cy="18" r="15.9" fill="none" stroke={personTone(ids, lane.person.id)} strokeWidth="3" strokeDasharray={`${lane.consistency ?? 0} 100`} strokeLinecap="round" />
                    </svg>
                    <span className="text-xs font-medium tabular-nums">{lane.consistency === null ? null : `${lane.consistency}%`}</span>
                  </span>
                  <span className="text-xs">{firstName(lane.person.name)}</span>
                  {lane.goalProgress?.current != null ? <span className="text-xs text-[var(--muted)]">{t(lane.goalProgress.currentMet ? "consistency.currentMet" : "consistency.current", { count: lane.goalProgress.current, target: lane.goalProgress.currentTarget ?? lane.goalProgress.target })}</span> : null}
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-[var(--muted)]">{input.consistencyGoal ? t(input.consistencyGoal.count === "days" ? "consistency.goalDays" : "consistency.goal", { target: input.consistencyGoal.target, days: input.consistencyGoal.periodDays }) : t(`consistency.note${wk}`, { days: s.totals.days })}</p>
          </Block>
          {s.together !== null ? (
            <Block title={t("together.title")}>
              <p className="text-4xl font-light tabular-nums tracking-[-0.04em]">{s.together}</p>
              <p className="mt-2 text-sm">{t("together.line", { a: firstName(s.lanes[0].person.name), b: firstName(s.lanes[1].person.name), count: s.together, days: s.totals.days })}</p>
            </Block>
          ) : null}
          {comebacks.length ? (
            <Block title={t("comeback.eyebrow")}>
              <p className="text-2xl font-light tracking-[-0.03em]">{t("comeback.title", { name: firstName(comebacks[0].person.name), gap: comebacks[0].comeback!.gap })}</p>
              <p className="mt-1 text-sm">{t("comeback.line", { day: day(comebacks[0].comeback!.back) })}</p>
              <p className="mt-2 text-xs text-[var(--muted)]">{t("comeback.note")}</p>
            </Block>
          ) : null}
        </Grid>
      ),
    });

    if (s.lanes.length === 1) {
      const lane = s.lanes[0];
      pages.push({
        id: "volume",
        title: t("pages.volume.title"),
        headline: s.totals.total !== null ? t("totals.title", { total: nf.number(s.totals.total), unit }) : t("pages.volume.headlineCount", { count: s.totals.checkins }),
        body: (
          <Grid>
            {s.totals.total !== null ? (
              <Block title={input.counter?.label ?? ""}>
                <p className="text-5xl font-light tabular-nums tracking-[-0.04em]">{nf.number(s.totals.total)} <span className="text-xl text-[var(--muted)]">{unit}</span></p>
                <p className="mt-2 text-sm">{t("soloDays.perDay", { value: nf.number(Math.round((s.totals.total / Math.max(1, lane.days.length)) * 10) / 10), unit })}</p>
              </Block>
            ) : null}
            {lane.best ? (
              <Block title={t("bestDay.eyebrow")}>
                <p className="text-5xl font-light tabular-nums tracking-[-0.04em]">{nf.number(lane.best.value)} <span className="text-xl text-[var(--muted)]">{unit}</span></p>
                <p className="mt-2 text-sm">{day(lane.best.day)}</p>
              </Block>
            ) : null}
            <Block title={s.bestWeekdays.length ? t("weekdays.title", { day: s.bestWeekdays.map((index) => weekdayNames[index]).join(" & ") }) : t("weekdays.even")}>
              <div className="flex h-24 items-end gap-2">
                {s.weekdays.map((count, index) => (
                  <div key={index} className="flex flex-1 flex-col items-center gap-1">
                    <span className="w-full rounded-t" style={{ height: `${Math.max(4, (count / Math.max(1, ...s.weekdays)) * 72)}px`, background: s.bestWeekdays.includes(index) ? "var(--main)" : "var(--main-line)" }} />
                    <span className="text-[10px] text-[var(--muted)]">{weekdayNames[index]}</span>
                  </div>
                ))}
              </div>
            </Block>
          </Grid>
        ),
      });
    } else pages.push({
      id: "volume",
      title: t("pages.volume.title"),
      headline: s.totals.total !== null ? t("totals.title", { total: nf.number(s.totals.total), unit }) : t("pages.volume.headlineCount", { count: s.totals.checkins }),
      body: (
        <Grid>
          {byTotal.length ? (
            <Block title={input.counter?.label ?? ""}>
              <div className="space-y-2.5">
                {byTotal.map((lane, index) => <Bar key={lane.person.id} label={firstName(lane.person.name)} value={lane.total ?? 0} max={byTotal[0].total ?? 1} figure={nf.number(lane.total ?? 0)} strong={index === 0} tone={personTone(ids, lane.person.id)} />)}
              </div>
            </Block>
          ) : null}
          <Block title={s.bestWeekdays.length ? t("weekdays.title", { day: s.bestWeekdays.map((index) => weekdayNames[index]).join(" & ") }) : t("weekdays.even")}>
            <div className="flex h-24 items-end gap-2">
              {s.weekdays.map((count, index) => (
                <div key={index} className="flex flex-1 flex-col items-center gap-1">
                  <span className="w-full rounded-t" style={{ height: `${Math.max(4, (count / Math.max(1, ...s.weekdays)) * 72)}px`, background: s.bestWeekdays.includes(index) ? "var(--main)" : "var(--main-line)" }} />
                  <span className="text-[10px] text-[var(--muted)]">{weekdayNames[index]}</span>
                </div>
              ))}
            </div>
          </Block>
          {bests.length ? (
            <Block title={t("bestDay.title", { name: firstName(bests[0].person.name), value: nf.number(bests[0].best!.value), unit, day: day(bests[0].best!.day) })}>
              <ul className="space-y-1.5 text-sm">
                {bests.map((lane) => <li key={lane.person.id} className="flex items-center gap-2"><Avatar id={lane.person.id} name={lane.person.name} ids={ids} size={5} />{firstName(lane.person.name)} <span className="text-[var(--muted)]">· {day(lane.best!.day)}</span><strong className="ml-auto font-medium tabular-nums">{nf.number(lane.best!.value)}</strong></li>)}
              </ul>
            </Block>
          ) : null}
        </Grid>
      ),
    });

    if (s.records.length) {
      pages.push({
        id: "records",
        title: t("records.eyebrow"),
        headline: t("records.headlineFlat", { count: new Set(s.records.map((row) => row.item.id)).size }),
        body: (
          <Grid>
            <Block title={t("records.list")} wide>
              <RecordsList rows={s.records} unit={input.recordUnit ?? ""} showPerson={s.lanes.length > 1} ids={ids} fmt={(value) => nf.number(value)} limit={full ? STORY_RECORD_GROUPS : undefined} />
            </Block>
          </Grid>
        ),
      });
    }

    if (s.notes.length) {
      pages.push({
        id: "words",
        title: t(input.people.length === 1 ? "pages.words.titleSolo" : "pages.words.title"),
        headline: wordsHeadline(t, s.notes.length, full),
        ownHeadline: true,
        body: (
          <QuoteWall
            headline={wordsHeadline(t, s.notes.length, full)}
            full={full}
            ids={ids}
            quotes={s.notes.map((note) => ({
              key: `${note.person.id}-${note.day}`,
              person: note.person,
              text: note.text,
              about: day(note.day),
              caption: `${firstName(note.person.name)} · ${day(note.day)}`,
            }))}
          />
        ),
      });
    }
    return present([...pages, ...metricsPage]);
  }
  return present(metricsPage);
}
