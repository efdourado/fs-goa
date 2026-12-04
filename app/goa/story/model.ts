import { comparisonScore, consistencyProgress, performancePlans, type ComparisonRule, type ProgressTracking } from "../../../lib/progress-tracking";
import type { ChallengeDetail, ChallengeField, Entry, Id } from "../types";
import { entryRatingReader, itemIdForEntry, valuesAsRecord } from "../utils";

/**
 * "The thread": a challenge told as one drawing plus an almanac of everything its data can say.
 *
 * Two shapes of challenge, one input:
 *  · rated (films, books, places) — every person is a line through the titles, rising and falling with
 *    their rating; the almanac ranks, groups by genre / decade / length / any property, finds critics,
 *    pairs and common ground.
 *  · dated (habits, reading, workouts) — every person is a lane across the days, streaks drawn solid;
 *    the almanac counts streaks, consistency, weekdays, comebacks, totals and personal records.
 *
 * Everything here is pure and says only what the data backs: a fact without enough behind it is left out,
 * never invented, and missing answers stay missing (never zero).
 */

export interface StoryPerson { id: Id; name: string }
export interface StoryProperty { label: string; value: string }
export interface StoryItem {
  id: Id;
  title: string;
  year?: number | null;
  genre?: string | null;
  runtime?: number | null;
  /** Author/director and any custom text property the library defines. */
  properties?: StoryProperty[];
}
/** `parts`: the value of each rating field when the form has several (food, ambience, value…). */
export interface StoryRating { personId: Id; itemId: Id; value: number; comment?: string | null; parts?: Record<Id, number> }
/** One rating field of a form with several — what its own ranking is called and the scale it's given on. */
export interface StoryDimension { id: Id; label: string; min: number; max: number }
export interface StoryExpectation { personId: Id; itemId: Id; value: number }
/** One dated check-in: a habit's day, a day's pages, a workout. `value` only when the day has a number. */
export interface StoryDay { personId: Id; day: string; value?: number | null; note?: string | null }
/** One record inside a workout: this item, this day, this number (the load). */
export interface StoryRecord { personId: Id; itemId: Id; day: string; value: number; sessionId?: string; metricKey?: string; label?: string; unit?: string; sessionAggregation?: "best" | "sum"; order?: string; recordOrder?: string; workload?: boolean; rule?: ComparisonRule; context?: { label: string; value: number; unit: string }; seriesLabel?: string; seriesValue?: number }

export interface StoryInput {
  resultPresentation?: import("../../../lib/result-presentation").ResultPresentation;
  resultsClosed?: boolean;
  title: string;
  noun: "film" | "book" | "place" | "item";
  people: StoryPerson[];
  items: StoryItem[];
  ratings: StoryRating[];
  expectations: StoryExpectation[];
  scale: { min: number; max: number };
  /**
   * Per item, the Goa score the ranking uses instead of the plain average (see `app/goa/score.ts`) and the
   * ratings it counts — used only when every one of them is a rating this story can see.
   */
  scores?: Record<Id, { value: number; count: number }>;
  /** The form's rating fields when it has two or more — each gets its own ranking. */
  dimensions?: StoryDimension[];
  days: StoryDay[];
  records: StoryRecord[];
  /**
   * What "keeping it up" means here. A habit or a reading log is daily: a run is days in a row. A workout is
   * something done a few times a week, so a run is weeks in a row with at least one — counting consecutive
   * days there would call three sessions a week a failure.
   */
  rhythm?: "day" | "week";
  consistencyGoal?: ProgressTracking["consistency"];
  ended?: boolean;
  /** The counted number's label and unit on a dated challenge ("Páginas", "km"). */
  counter?: { label: string; unit?: string | null } | null;
  recordLabel?: string | null;
  /** The record's unit ("kg") — from the field, or read off a label like "Carga (kg)". */
  recordUnit?: string | null;
  startsOn?: string | null;
  endsOn?: string | null;
  today: string;
}

export interface Landed { personId: Id; name: string; value: number }
/**
 * One title on the drawing. `average` is the plain average of what people gave (rounded, what's displayed as
 * "average"); `score` is what it ranks by — the Goa score when there is one, at full precision, so 4.74 and 4.72
 * stay apart even though both read 4.7.
 */
export interface ItemScore { item: StoryItem; average: number; score: number; ratings: Landed[]; spread: number }
export interface GroupStat { key: string; count: number; average: number; score: number; items: string[] }

/** A note pinned onto the drawing at one title (and optionally one person's point on it). */
export type RatedNote =
  | { kind: "favourite"; itemId: Id; value: number }
  | { kind: "split"; itemId: Id; low: number; high: number }
  | { kind: "surprise"; itemId: Id; expected: number; actual: number }
  | { kind: "flop"; itemId: Id; value: number }
  | { kind: "loner"; itemId: Id; personId: Id; value: number }
  | { kind: "quote"; itemId: Id; personId: Id; text: string };

export interface RatedStory {
  kind: "rated";
  stations: ItemScore[];
  /** Per person, their rating at each station (null when they skipped it). */
  threads: Array<{ person: StoryPerson; values: Array<number | null> }>;
  notes: RatedNote[];
  totals: { people: number; items: number; ratings: number; comments: number; minutes: number | null };
  mood: "sync" | "mixed" | "apart";
  ranking: ItemScore[];
  /** Per rating field (when the form has several): titles ranked by that field's plain average. */
  dimensions: Array<{ dimension: StoryDimension; ranking: Array<{ item: StoryItem; average: number; count: number }> }>;
  genres: GroupStat[];
  /** Every release year with its titles, oldest first — shown once there are two different years. */
  years: GroupStat[];
  length: { longest: ItemScore; shortest: ItemScore; longAverage: number | null; shortAverage: number | null } | null;
  properties: Array<{ label: string; best: GroupStat; runnerUp: GroupStat | null }>;
  critics: Array<{ person: StoryPerson; average: number; count: number; top: number; favourite: ItemScore | null }>;
  pairs: Array<{ a: StoryPerson; b: StoryPerson; agreement: number; shared: number }>;
  commonGround: Array<{ a: StoryPerson; b: StoryPerson; agreement: number; genre: string; aAverage: number; bAverage: number }>;
  surprises: Array<{ item: StoryItem; expected: number; actual: number }>;
  quotes: Array<{ person: StoryPerson; item: StoryItem; value: number; text: string }>;
  /** Exactly two people: what each brought, instead of how "in sync" they are. */
  duo: Duo | null;
  /** One person: how they use the scale, their perfect scores, how good their instincts are. */
  solo: Solo | null;
}

/** A title seen by both, with each one's number. */
export interface DuoTitle { item: StoryItem; a: number; b: number }

/**
 * Two people read as a mix, not a score: where they met, what each brought (titles one lifted above the
 * other), the one they both loved most, the one they'll argue about, and how each leans by genre.
 */
export interface Duo {
  a: StoryPerson;
  b: StoryPerson;
  met: DuoTitle[];
  aBrought: DuoTitle[];
  bBrought: DuoTitle[];
  /** Titles both rated that fall in none of the three (a small difference, not a gift either way). */
  between: number;
  sharedFavourite: DuoTitle | null;
  argument: DuoTitle | null;
  aAverage: number;
  bAverage: number;
  leanings: Array<{ genre: string; a: number; b: number; count: number }>;
}

export interface Solo {
  person: StoryPerson;
  average: number;
  /** How many ratings fell on each step of the scale, low to high. */
  distribution: Array<{ value: number; count: number }>;
  perfect: ItemScore[];
  /** The lowest few (three once there are six or more, else one), lowest first; the perfect scores never repeat one. */
  lowest: ItemScore[];
  /** Guess against rating, when there were guesses: the typical miss, and how many landed within half a point. */
  instincts: { miss: number; close: number; total: number } | null;
}

export interface Lane {
  person: StoryPerson;
  /** Every logged day, ascending, with its number when it has one. */
  days: Array<{ day: string; value: number | null }>;
  total: number | null;
  /** The longest run, its length in the story's rhythm (days, or weeks for a workout). */
  longest: { from: string; to: string; length: number } | null;
  current: number;
  /** Every run, first to last logged day — what the thread draws as one solid stroke. */
  runs: Array<{ from: string; to: string }>;
  /** How much of the time they showed up: % of the days, or of the weeks. */
  consistency: number | null;
  goalProgress?: ReturnType<typeof consistencyProgress>;
  /** Weekly rhythm only: check-ins per week, on average. */
  perWeek: number | null;
  best: { day: string; value: number } | null;
  comeback: { gap: number; back: string } | null;
}

export interface DatedStory {
  kind: "dated";
  rhythm: "day" | "week";
  from: string;
  to: string;
  lanes: Lane[];
  totals: { people: number; days: number; checkins: number; total: number | null };
  weekdays: number[];
  /** The weekdays that stand out (tied at the top, clearly above the rest); empty when the week is even. */
  bestWeekdays: number[];
  /** Workouts: per exercise, where it started, the best it reached, and every session's number in order. */
  records: Array<{ item: StoryItem; first: number; best: number; bestDay: string; person: StoryPerson; sessions: number; series: number[]; days: string[]; metricKey?: string; label?: string; unit?: string; sessionAggregation?: "best" | "sum"; workload?: boolean; rule?: ComparisonRule; context?: StoryRecord["context"]; seriesLabel?: string; seriesValue?: number }>;
  notes: Array<{ person: StoryPerson; day: string; text: string }>;
  /** Two people: the days both of them showed up. */
  together: number | null;
}

export type Story = RatedStory | DatedStory | { kind: "empty" };

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const round1 = (value: number) => Math.round(value * 10) / 10;

export function addDaysKey(day: string, offset: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
/** Which week a day falls in (weeks start on Monday), as a running number — consecutive weeks differ by one. */
export function weekIndex(day: string): number {
  // 1970-01-05 was a Monday.
  return Math.floor((Date.parse(`${day}T12:00:00Z`) - Date.parse("1970-01-05T00:00:00Z")) / (7 * 86_400_000));
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

/** Groups scored titles by a key, keeping only groups with enough titles to mean something. */
function groupBy(scores: ItemScore[], keyOf: (item: StoryItem) => string | null, minCount = 1): GroupStat[] {
  const map = new Map<string, ItemScore[]>();
  for (const score of scores) {
    const key = keyOf(score.item);
    if (!key) continue;
    map.set(key, [...(map.get(key) ?? []), score]);
  }
  return [...map.entries()]
    .filter(([, list]) => list.length >= minCount)
    .map(([key, list]) => ({
      key, count: list.length, average: round1(mean(list.map((station) => station.average))),
      score: mean(list.map((station) => station.score)), items: list.map((station) => station.item.title),
    }))
    // One title is an anecdote, not a pattern: groups of two or more rank first.
    .sort((a, b) => Number(b.count >= 2) - Number(a.count >= 2) || b.score - a.score || b.count - a.count);
}

function buildRated(input: StoryInput): RatedStory | null {
  const range = Math.max(1e-9, input.scale.max - input.scale.min);
  const nameOf = new Map(input.people.map((person) => [person.id, person.name]));
  const personOf = new Map(input.people.map((person) => [person.id, person]));
  const ratings = input.ratings.filter((rating) => nameOf.has(rating.personId));
  const stations: ItemScore[] = [];
  for (const item of input.items) {
    const landed = ratings.filter((rating) => rating.itemId === item.id).map((rating) => ({ personId: rating.personId, name: nameOf.get(rating.personId)!, value: rating.value }));
    if (!landed.length) continue;
    const values = landed.map((row) => row.value);
    // The Goa score only when it counts exactly the ratings on screen; otherwise the plain average ranks.
    const goa = input.scores?.[item.id];
    const score = goa && goa.count === landed.length ? goa.value : mean(values);
    stations.push({ item, average: round1(mean(values)), score, ratings: landed, spread: (Math.max(...values) - Math.min(...values)) / range });
  }
  if (!stations.length) return null;

  const group = input.people.length > 1;
  const shared = stations.filter((station) => station.ratings.length >= 2);
  const typicalSpread = shared.length ? mean(shared.map((station) => station.spread)) : 0;
  const ranking = [...stations].sort((a, b) => b.score - a.score || b.ratings.length - a.ratings.length);
  const valueOf = (personId: Id, itemId: Id) => ratings.find((rating) => rating.personId === personId && rating.itemId === itemId)?.value ?? null;

  // Pinned notes: each only when it tells something.
  const notes: RatedNote[] = [];
  if (stations.length >= 2) notes.push({ kind: "favourite", itemId: ranking[0].item.id, value: ranking[0].average });
  const split = group ? [...shared].sort((a, b) => b.spread - a.spread)[0] : undefined;
  if (split && split.spread >= 0.3) {
    const values = split.ratings.map((row) => row.value);
    notes.push({ kind: "split", itemId: split.item.id, low: Math.min(...values), high: Math.max(...values) });
    // The one furthest from everyone else on that title.
    if (split.ratings.length >= 3) {
      const gaps = split.ratings.map((row) => ({ row, gap: Math.abs(row.value - mean(split.ratings.filter((other) => other !== row).map((other) => other.value))) }));
      const loner = gaps.sort((a, b) => b.gap - a.gap)[0];
      if (loner.gap / range >= 0.35) notes.push({ kind: "loner", itemId: split.item.id, personId: loner.row.personId, value: loner.row.value });
    }
  }
  const surprises = stations.flatMap((station) => {
    const pairs = station.ratings.flatMap((row) => {
      const guess = input.expectations.find((expectation) => expectation.personId === row.personId && expectation.itemId === station.item.id);
      return guess ? [[guess.value, row.value] as const] : [];
    });
    return pairs.length ? [{ item: station.item, expected: round1(mean(pairs.map((pair) => pair[0]))), actual: round1(mean(pairs.map((pair) => pair[1]))) }] : [];
  }).sort((a, b) => Math.abs(b.actual - b.expected) - Math.abs(a.actual - a.expected));
  if (surprises[0] && Math.abs(surprises[0].actual - surprises[0].expected) / range >= 0.2) {
    notes.push({ kind: "surprise", itemId: surprises[0].item.id, expected: surprises[0].expected, actual: surprises[0].actual });
  }
  if (stations.length >= 4 && (ranking[0].average - ranking.at(-1)!.average) / range >= 0.25) {
    notes.push({ kind: "flop", itemId: ranking.at(-1)!.item.id, value: ranking.at(-1)!.average });
  }
  const quotes = ratings
    .filter((rating) => rating.comment?.trim())
    .sort((a, b) => Number(b.itemId === split?.item.id) - Number(a.itemId === split?.item.id) || b.comment!.length - a.comment!.length)
    .map((rating) => ({ person: personOf.get(rating.personId)!, item: input.items.find((item) => item.id === rating.itemId)!, value: rating.value, text: rating.comment!.trim() }));
  const pinnedQuote = quotes.find((quote) => quote.text.length <= 140);
  if (pinnedQuote) notes.push({ kind: "quote", itemId: pinnedQuote.item.id, personId: pinnedQuote.person.id, text: pinnedQuote.text });

  // Length: longest vs shortest, and whether long ones were worth it.
  const timed = stations.filter((station) => station.item.runtime);
  const length = timed.length >= 2
    ? (() => {
        const byLength = [...timed].sort((a, b) => b.item.runtime! - a.item.runtime!);
        const long = timed.filter((station) => station.item.runtime! > 120);
        const short = timed.filter((station) => station.item.runtime! <= 120);
        return {
          longest: byLength[0], shortest: byLength.at(-1)!,
          longAverage: long.length ? round1(mean(long.map((station) => station.average))) : null,
          shortAverage: short.length ? round1(mean(short.map((station) => station.average))) : null,
        };
      })()
    : null;

  // Any text property with a value that repeats (two titles by one director) earns a line.
  const labels = [...new Set(stations.flatMap((station) => (station.item.properties ?? []).map((property) => property.label)))];
  const properties = labels.flatMap((label) => {
    const stats = groupBy(stations, (item) => item.properties?.find((property) => property.label === label)?.value ?? null, 2);
    return stats.length ? [{ label, best: stats[0], runnerUp: stats[1] ?? null }] : [];
  });

  const critics = input.people.flatMap((person) => {
    const mine = ratings.filter((rating) => rating.personId === person.id);
    if (!mine.length) return [];
    const top = mine.filter((rating) => rating.value >= input.scale.max).length;
    const best = [...mine].sort((a, b) => b.value - a.value)[0];
    return [{ person, average: round1(mean(mine.map((rating) => rating.value))), count: mine.length, top, favourite: stations.find((station) => station.item.id === best.itemId) ?? null }];
  }).sort((a, b) => a.average - b.average);

  // Pairs: agreement over the titles both rated, and where two people who disagree still meet.
  const pairs: RatedStory["pairs"] = [];
  const commonGround: RatedStory["commonGround"] = [];
  for (const [index, a] of input.people.entries()) {
    for (const b of input.people.slice(index + 1)) {
      const both = stations.filter((station) => valueOf(a.id, station.item.id) !== null && valueOf(b.id, station.item.id) !== null);
      if (both.length < 3) continue;
      const agreement = Math.round(Math.max(0, 1 - mean(both.map((station) => Math.abs(valueOf(a.id, station.item.id)! - valueOf(b.id, station.item.id)!))) / range) * 100);
      pairs.push({ a, b, agreement, shared: both.length });
      const genres = new Map<string, Array<[number, number]>>();
      for (const station of both) {
        if (!station.item.genre) continue;
        genres.set(station.item.genre, [...(genres.get(station.item.genre) ?? []), [valueOf(a.id, station.item.id)!, valueOf(b.id, station.item.id)!]]);
      }
      const liked = [...genres.entries()]
        .map(([genre, rows]) => ({ genre, aAverage: round1(mean(rows.map((row) => row[0]))), bAverage: round1(mean(rows.map((row) => row[1]))) }))
        .filter((row) => (Math.min(row.aAverage, row.bAverage) - input.scale.min) / range >= 0.7)
        .sort((x, y) => Math.min(y.aAverage, y.bAverage) - Math.min(x.aAverage, x.bAverage))[0];
      if (liked) commonGround.push({ a, b, agreement, ...liked });
    }
  }
  pairs.sort((x, y) => y.agreement - x.agreement);
  // Common ground only means something between people who usually don't agree: below the group's median pair.
  const medianAgreement = pairs.length ? pairs[Math.floor(pairs.length / 2)].agreement : 0;
  const meeting = commonGround.filter((row) => row.agreement < Math.min(80, medianAgreement)).sort((x, y) => x.agreement - y.agreement);

  return {
    kind: "rated",
    stations,
    threads: input.people.map((person) => ({ person, values: stations.map((station) => valueOf(person.id, station.item.id)) })),
    notes,
    totals: {
      people: input.people.length,
      items: stations.length,
      ratings: ratings.length,
      comments: ratings.filter((rating) => rating.comment?.trim()).length,
      minutes: timed.length ? timed.reduce((sum, station) => sum + station.item.runtime! * station.ratings.length, 0) / Math.max(1, input.people.length) : null,
    },
    mood: typicalSpread < 0.15 ? "sync" : typicalSpread < 0.35 ? "mixed" : "apart",
    ranking,
    dimensions: (input.dimensions ?? []).length >= 2 ? (input.dimensions ?? []).flatMap((dimension) => {
      const rows = stations.flatMap((station) => {
        const values = ratings.filter((rating) => rating.itemId === station.item.id && typeof rating.parts?.[dimension.id] === "number").map((rating) => rating.parts![dimension.id]);
        return values.length ? [{ item: station.item, average: round1(mean(values)), exact: mean(values), count: values.length }] : [];
      }).sort((a, b) => b.exact - a.exact || b.count - a.count);
      return rows.length ? [{ dimension, ranking: rows.map(({ item, average, count }) => ({ item, average, count })) }] : [];
    }) : [],
    genres: (() => { const stats = groupBy(stations, (item) => item.genre ?? null); return stats.length >= 2 ? stats : []; })(),
    years: (() => { const stats = groupBy(stations, (item) => (item.year ? String(item.year) : null)).sort((a, b) => a.key.localeCompare(b.key)); return stats.length >= 2 ? stats : []; })(),
    length,
    properties,
    critics: group ? critics : [],
    pairs: group ? pairs : [],
    commonGround: group ? meeting.slice(0, 3) : [],
    surprises: surprises.slice(0, 4),
    quotes,
    duo: input.people.length === 2 ? buildDuo(input, stations, valueOf, range) : null,
    solo: input.people.length === 1 ? buildSolo(input, stations, ratings, range) : null,
  };
}

function buildDuo(input: StoryInput, stations: ItemScore[], valueOf: (personId: Id, itemId: Id) => number | null, range: number): Duo | null {
  const [a, b] = input.people;
  const both: DuoTitle[] = stations.flatMap((station) => {
    const va = valueOf(a.id, station.item.id);
    const vb = valueOf(b.id, station.item.id);
    return va !== null && vb !== null ? [{ item: station.item, a: va, b: vb }] : [];
  });
  if (!both.length) return null;
  // Within a tenth of the scale they met; beyond a fifth, one of them brought the title.
  const gap = (row: DuoTitle) => (row.a - row.b) / range;
  const byGap = (x: DuoTitle, y: DuoTitle) => Math.abs(gap(y)) - Math.abs(gap(x));
  const leanings = new Map<string, Array<[number, number]>>();
  for (const row of both) {
    if (!row.item.genre) continue;
    leanings.set(row.item.genre, [...(leanings.get(row.item.genre) ?? []), [row.a, row.b]]);
  }
  const argument = [...both].sort(byGap)[0];
  const met = both.filter((row) => Math.abs(gap(row)) <= 0.1);
  const aBrought = both.filter((row) => gap(row) >= 0.2).sort(byGap);
  const bBrought = both.filter((row) => gap(row) <= -0.2).sort(byGap);
  return {
    a, b, met, aBrought, bBrought,
    between: both.length - met.length - aBrought.length - bBrought.length,
    sharedFavourite: [...both].sort((x, y) => Math.min(y.a, y.b) - Math.min(x.a, x.b) || (y.a + y.b) - (x.a + x.b))[0] ?? null,
    argument: argument && Math.abs(gap(argument)) >= 0.3 ? argument : null,
    aAverage: round1(mean(both.map((row) => row.a))),
    bAverage: round1(mean(both.map((row) => row.b))),
    leanings: [...leanings.entries()]
      .map(([genre, rows]) => ({ genre, a: round1(mean(rows.map((row) => row[0]))), b: round1(mean(rows.map((row) => row[1]))), count: rows.length }))
      .sort((x, y) => y.count - x.count || (y.a + y.b) - (x.a + x.b)),
  };
}

function buildSolo(input: StoryInput, stations: ItemScore[], ratings: StoryRating[], range: number): Solo | null {
  const person = input.people[0];
  const mine = ratings.filter((rating) => rating.personId === person.id);
  if (!mine.length) return null;
  // Steps of half a point on a 0–5 scale, whole points on wider ones.
  const step = range <= 5 ? 0.5 : range <= 10 ? 1 : range / 10;
  const buckets = new Map<number, number>();
  for (let value = input.scale.min; value <= input.scale.max + 1e-9; value += step) buckets.set(round1(value), 0);
  for (const rating of mine) {
    const key = round1(Math.round((rating.value - input.scale.min) / step) * step + input.scale.min);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  const top = Math.max(...mine.map((rating) => rating.value));
  const guesses = mine.flatMap((rating) => {
    const guess = input.expectations.find((row) => row.personId === person.id && row.itemId === rating.itemId);
    return guess ? [Math.abs(guess.value - rating.value)] : [];
  });
  const byValue = [...stations].sort((x, y) => x.score - y.score);
  // The lowest are picked first and the perfect scores leave them out: no title sits on both shelves, even when
  // everything got the same note (three titles: one lowest, the other two perfect).
  const lowest = byValue.length >= 3 ? byValue.slice(0, byValue.length >= 6 ? 3 : 1) : [];
  const lowestIds = new Set(lowest.map((station) => station.item.id));
  // What they actually gave, never the score: a 5 they typed stays a 5 here. The latest ones first.
  const perfect = stations
    .filter((station) => !lowestIds.has(station.item.id) && Math.max(...station.ratings.map((row) => row.value)) >= top && top >= input.scale.max - step)
    .reverse();
  return {
    person,
    average: round1(mean(mine.map((rating) => rating.value))),
    distribution: [...buckets.entries()].map(([value, count]) => ({ value, count })),
    perfect,
    lowest,
    instincts: guesses.length ? { miss: round1(mean(guesses)), close: guesses.filter((miss) => miss <= 0.5).length, total: guesses.length } : null,
  };
}

function buildDated(input: StoryInput): DatedStory | null {
  const known = new Set(input.people.map((person) => person.id));
  const days = input.days.filter((row) => known.has(row.personId));
  if (!days.length) return null;
  const sortedDays = days.map((row) => row.day).sort();
  const from = [input.startsOn, sortedDays[0]].filter(Boolean).sort()[0]!;
  const lastLogged = sortedDays.at(-1)!;
  const end = input.endsOn && input.endsOn < input.today ? input.endsOn : input.today;
  const to = lastLogged > end ? lastLogged : end;
  const elapsed = daysBetween(from, to) + 1;
  const hasValues = days.some((row) => typeof row.value === "number");
  const weekly = input.rhythm === "week";

  const lanes: Lane[] = input.people.map((person) => {
    const byDay = new Map<string, number | null>();
    for (const row of days.filter((candidate) => candidate.personId === person.id)) {
      const previous = byDay.get(row.day);
      const value = typeof row.value === "number" ? row.value : null;
      byDay.set(row.day, value === null ? previous ?? null : (previous ?? 0) + value);
    }
    const logged = [...byDay.entries()].map(([day, value]) => ({ day, value })).sort((a, b) => a.day.localeCompare(b.day));
    let longest: Lane["longest"] = null;
    let comeback: Lane["comeback"] = null;
    const runs: Lane["runs"] = [];
    // One step of the rhythm: the next day, or the next week (any day of it).
    const step = (from: string, to: string) => (weekly ? weekIndex(to) - weekIndex(from) : daysBetween(from, to));
    let runStart = logged[0]?.day ?? "";
    for (let index = 0; index < logged.length; index += 1) {
      const day = logged[index].day;
      const previous = logged[index - 1]?.day;
      if (previous && step(previous, day) > 1) {
        const gap = daysBetween(previous, day) - 1;
        // Daily: three days off is a break. Weekly: only a whole week skipped is.
        if ((weekly || gap >= 3) && (!comeback || gap > comeback.gap)) comeback = { gap, back: day };
        runStart = day;
      }
      if (runs.at(-1)?.from === runStart) runs.at(-1)!.to = day;
      else runs.push({ from: runStart, to: day });
      const length = step(runStart, day) + 1;
      // The same run still growing (a later day of the same week) moves its end, even at the same length.
      if (!longest || length > longest.length || longest.from === runStart) longest = { from: runStart, to: day, length };
    }
    let current = 0;
    if (weekly) {
      const weeks = new Set(logged.map((row) => weekIndex(row.day)));
      // This week still counts as "going" while it has no workout yet, as long as last week had one.
      let cursor = weekIndex(input.today);
      if (!weeks.has(cursor)) cursor -= 1;
      for (; weeks.has(cursor); cursor -= 1) current += 1;
    } else {
      for (let cursor = input.today; byDay.has(cursor) || (current === 0 && byDay.has(addDaysKey(cursor, -1))); cursor = addDaysKey(cursor, -1)) {
        if (byDay.has(cursor)) current += 1;
        else if (current > 0) break;
      }
    }
    const weeksElapsed = Math.max(1, weekIndex(to) - weekIndex(from) + 1);
    const weeksLogged = new Set(logged.map((row) => weekIndex(row.day))).size;
    const valued = logged.filter((row): row is { day: string; value: number } => row.value !== null);
    const goalProgress = input.consistencyGoal ? consistencyProgress(
      days.filter((row) => row.personId === person.id).map((row) => row.day), from, to, input.consistencyGoal, Boolean(input.ended), input.endsOn,
    ) : undefined;
    return {
      person,
      goalProgress,
      days: logged,
      total: hasValues ? valued.reduce((sum, row) => sum + row.value, 0) : null,
      longest: longest && longest.length >= 2 ? longest : null,
      current,
      runs,
      consistency: goalProgress ? goalProgress.value : !logged.length ? null : Math.round(((weekly ? weeksLogged / weeksElapsed : logged.length / elapsed)) * 100),
      perWeek: weekly && logged.length ? round1(logged.length / weeksElapsed) : null,
      best: valued.length ? valued.reduce((best, row) => (row.value > best.value ? row : best)) : null,
      comeback,
    };
  }).filter((lane) => lane.days.length || Boolean(input.consistencyGoal));

  const weekdays = [0, 0, 0, 0, 0, 0, 0];
  for (const lane of lanes) for (const row of lane.days) weekdays[new Date(`${row.day}T12:00:00Z`).getUTCDay()] += 1;
  const peak = Math.max(...weekdays);
  const bestWeekdays = peak > 0 && peak >= mean(weekdays) * 1.15 ? weekdays.flatMap((count, index) => (count === peak ? [index] : [])) : [];

  // Workouts: for each item, where the number started and the best it reached.
  const records: DatedStory["records"] = [];
  const recordKeys = new Map<string, StoryRecord[]>();
  const orderedRecords = input.records.filter((row) => known.has(row.personId))
    .sort((a, b) => a.day.localeCompare(b.day) || (a.order ?? "").localeCompare(b.order ?? "") || (a.recordOrder ?? "").localeCompare(b.recordOrder ?? ""));
  const baseKey = (row: StoryRecord) => JSON.stringify([row.personId, row.itemId, row.metricKey, row.seriesValue]);
  // Contextual comparisons follow the latest recorded context, while retaining its complete history.
  const latestContext = new Map<string, number>();
  for (const row of orderedRecords) if (row.context) latestContext.set(baseKey(row), row.context.value);
  for (const record of orderedRecords) {
    if (record.context && latestContext.get(baseKey(record)) !== record.context.value) continue;
    const key = JSON.stringify([baseKey(record), record.context?.value]);
    const list = recordKeys.get(key) ?? [];
    list.push(record);
    recordKeys.set(key, list);
  }
  for (const ordered of recordKeys.values()) {
    const item = input.items.find((candidate) => candidate.id === ordered[0].itemId);
    if (!item) continue;
    const rule = ordered[0].rule;
    const sessions = new Map<string, { day: string; value: number }>();
    for (const row of ordered) {
      const key = row.sessionId ?? row.day;
      const previous = sessions.get(key);
      const value = row.sessionAggregation === "sum" ? (previous?.value ?? 0) + row.value
        : !previous || rule?.direction === "descriptive" || comparisonScore(row.value, rule) > comparisonScore(previous.value, rule) ? row.value : previous.value;
      sessions.set(key, { day: row.day, value });
    }
    const series = [...sessions.values()];
    const best = rule?.direction === "descriptive" ? series[series.length - 1]
      : series.reduce((top, row) => comparisonScore(row.value, rule) > comparisonScore(top.value, rule) ? row : top);
    records.push({ item, first: series[0].value, best: best.value, bestDay: best.day,
      person: input.people.find((person) => person.id === ordered[0].personId)!, sessions: series.length,
      series: series.map((row) => row.value), days: series.map((row) => row.day),
      metricKey: ordered[0].metricKey, label: ordered[0].label, unit: ordered[0].unit, sessionAggregation: ordered[0].sessionAggregation,
      workload: ordered[0].workload, rule, context: ordered[0].context, seriesLabel: ordered[0].seriesLabel, seriesValue: ordered[0].seriesValue });
  }
  for (let index = records.length - 1; index >= 0; index--) {
    const contextual = records[index];
    if (!contextual.context || !contextual.metricKey?.includes(":at:")) continue;
    const base = records.find((row) => row.person.id === contextual.person.id && row.item.id === contextual.item.id && row.seriesValue === contextual.seriesValue && row.metricKey === contextual.metricKey?.split(":at:")[0]);
    if (base && JSON.stringify([base.series, base.days]) === JSON.stringify([contextual.series, contextual.days])) {
      base.context = contextual.context;
      records.splice(index, 1);
    }
  }
  // Stable item/field order keeps unrelated percentages out of a global ranking.

  return {
    kind: "dated",
    rhythm: weekly ? "week" : "day",
    from,
    to,
    lanes,
    totals: { people: lanes.length, days: elapsed, checkins: days.length, total: hasValues ? lanes.reduce((sum, lane) => sum + (lane.total ?? 0), 0) : null },
    weekdays,
    bestWeekdays,
    records,
    together: lanes.length === 2
      ? lanes[0].days.filter((row) => lanes[1].days.some((other) => other.day === row.day)).length
      : null,
    notes: days
      .filter((row) => row.note?.trim())
      .sort((a, b) => b.note!.length - a.note!.length)
      .map((row) => ({ person: input.people.find((person) => person.id === row.personId)!, day: row.day, text: row.note!.trim() })),
  };
}

export function buildStory(input: StoryInput): Story {
  return buildRated(input) ?? buildDated(input) ?? { kind: "empty" };
}

// ── From a real challenge ──────────────────────────────────────────────────

function textProperties(item: ChallengeDetail["items"][number]): StoryProperty[] {
  const catalog = item.catalogItem;
  if (!catalog) return [];
  const out: StoryProperty[] = [];
  if (catalog.author) out.push({ label: catalog.kind === "film" ? "director" : "author", value: catalog.author });
  for (const attribute of catalog.attributes ?? []) {
    if (attribute.type === "text" && typeof attribute.value === "string" && attribute.value.trim()) out.push({ label: attribute.label, value: attribute.value.trim() });
  }
  return out;
}

/** The single counted number of a dated form (pages, km), when it has exactly one. */
function counterOf(fields: ChallengeField[]): ChallengeField | null {
  const numbers = fields.filter((field) => field.id && field.type === "number");
  return numbers.length === 1 ? numbers[0] : null;
}

export function storyFromChallenge(challenge: ChallengeDetail, entries: Entry[], today: string): StoryInput {
  const readRating = entryRatingReader(challenge);
  const ratingTypes = new Set(challenge.entryTypes.filter((type) => type.purpose === "rating" && type.answerScope !== "shared").map((type) => type.id));
  const expectationType = challenge.entryTypes.find((type) => type.purpose === "expectation");
  const expectationField = expectationType?.fields.find((field) => field.type === "rating")?.id;
  const textFields = new Set(challenge.entryTypes.flatMap((type) => type.fields.filter((field) => field.type === "text").map((field) => field.id)));
  const ratingField = challenge.entryTypes.find((type) => ratingTypes.has(type.id))?.fields.find((field) => field.type === "rating");
  // A form with several rating fields (food, ambience, value) ranks each one too.
  const dimensionFields = challenge.entryTypes.filter((type) => ratingTypes.has(type.id))
    .flatMap((type) => type.fields.filter((field) => field.type === "rating" && field.id));
  const dimensions: StoryDimension[] = dimensionFields.length >= 2
    ? dimensionFields.map((field) => ({ id: field.id!, label: field.label, min: field.config?.min ?? 0, max: field.config?.max ?? 5 }))
    : [];
  // Dated types: anything recorded per day that isn't a rating or an expectation.
  const recordTypes = challenge.entryTypes.filter((type) => type.parentTypeId && type.answerScope !== "shared" && !ratingTypes.has(type.id) && type.purpose !== "expectation");
  const recordType = recordTypes[0];
  const datedTypes = challenge.entryTypes.filter((type) =>
    !ratingTypes.has(type.id) && type.purpose !== "expectation" && !type.parentTypeId && type.answerScope !== "shared"
    && (type.cardinality === "once_per_day" || type.cardinality === "once_per_item_day" || type.purpose === "checkin" || type.purpose === "progress" || type.submissionMode === "daily"));
  const counters = new Map(datedTypes.map((type) => [type.id, counterOf(type.fields)]));
  const performance = challenge.trackingSettings?.performance;
  const plans = performancePlans(recordType?.fields ?? [], performance);
  const readNumber = (raw: unknown): number | null => {
    if ((typeof raw !== "number" && typeof raw !== "string") || (typeof raw === "string" && !raw.trim())) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  };
  const recordField = plans[0]?.fields[0] ?? null;

  const ratings: StoryRating[] = [];
  const expectations: StoryExpectation[] = [];
  const days: StoryDay[] = [];
  const records: StoryRecord[] = [];
  const visitOrder = new Map(entries.map((entry) => [entry.id, entry.submittedAt]));
  const visitDay = new Map(entries.map((entry) => [entry.id, entry.occurredOn ?? entry.submittedAt?.slice(0, 10) ?? null]));
  const appendRecords = (entry: Entry, fields: ChallengeField[], itemId: string, day: string) => {
    const values = valuesAsRecord(entry.values);
    const seriesField = fields.find((field) => field.id === performance?.seriesFieldId);
    const seriesValue = seriesField?.id ? readNumber(values[seriesField.id]) : null;
    if (performance?.seriesFieldId && (!seriesField || seriesValue === null)) return;
    for (const plan of performancePlans(fields, performance)) {
      const raw = plan.fields.map((field) => values[field.id!]);
      if (raw.some((value) => readNumber(value) === null)) continue;
      const numbers = raw.map(Number);
      if (numbers.some((value) => !Number.isFinite(value) || (plan.product && value < 0))) continue;
      const value = plan.product ? numbers.reduce((product, n) => product * n, 1) : numbers[0];
      if (!Number.isFinite(value)) continue;
      const record: StoryRecord = { order: entry.parentEntryId ? visitOrder.get(entry.parentEntryId) : entry.submittedAt, recordOrder: `${entry.submittedAt ?? ""}:${entry.id}`, personId: entry.userId!, itemId, day, value, sessionId: entry.parentEntryId ?? entry.id,
        // Component fields remain interpretable when the formula sums the workload across sets.
        sessionAggregation: plan.product || performance?.mode !== "product" ? performance?.sessionAggregation : "best",
        metricKey: plan.fields.map((field) => field.id).join(":"), label: plan.fields.map((field) => field.label).join(" × "),
        unit: plan.product ? "" : plan.fields[0].config?.unit ?? plan.fields[0].label.match(/\(([^)]+)\)\s*$/)?.[1] ?? "",
        workload: plan.product, rule: plan.rule, ...(seriesValue !== null ? { seriesLabel: seriesField!.label, seriesValue } : {}) };
      records.push(record);
      if (plan.product && seriesValue !== null && performance?.sessionAggregation === "sum") {
        records.push({ ...record, metricKey: `${record.metricKey}:total`, seriesValue: undefined, seriesLabel: undefined });
      }
      const contextField = fields.find((field) => field.id === plan.rule?.contextFieldId);
      const contextValue = contextField?.id ? readNumber(values[contextField.id]) : null;
      if (contextField && contextValue !== null) records.push({ ...record,
        metricKey: `${record.metricKey}:at:${contextField.id}`, sessionAggregation: "best",
        context: { label: contextField.label, value: contextValue, unit: contextField.config?.unit ?? "" } });
    }
  };
  for (const entry of entries) {
    if (!entry.userId) continue;
    const values = valuesAsRecord(entry.values);
    const note = [...textFields].map((id) => values[id ?? ""]).find((raw) => typeof raw === "string" && raw.trim()) as string | undefined;
    const itemId = itemIdForEntry(entry);
    const nestedType = recordTypes.find((type) => type.id === entry.entryTypeId);
    if (ratingTypes.has(entry.entryTypeId ?? "") && itemId) {
      const value = readRating(entry);
      const parts = dimensions.length
        ? Object.fromEntries(dimensions.flatMap((dimension) => {
          const part = Number(values[dimension.id]);
          return values[dimension.id] !== null && values[dimension.id] !== undefined && values[dimension.id] !== "" && Number.isFinite(part) ? [[dimension.id, part]] : [];
        }))
        : undefined;
      if (value !== null) ratings.push({ personId: entry.userId, itemId, value, comment: note ?? null, ...(parts ? { parts } : {}) });
    } else if (expectationType && entry.entryTypeId === expectationType.id && expectationField && itemId) {
      const value = Number(values[expectationField]);
      if (Number.isFinite(value)) expectations.push({ personId: entry.userId, itemId, value });
    } else if (nestedType && itemId) {
      const day = entry.parentEntryId ? visitDay.get(entry.parentEntryId) : entry.occurredOn;
      if (!day) continue;
      appendRecords(entry, nestedType.fields, itemId, day);
    } else if (datedTypes.some((type) => type.id === entry.entryTypeId)) {
      const day = entry.occurredOn ?? entry.submittedAt?.slice(0, 10);
      if (!day) continue;
      const counter = counters.get(entry.entryTypeId ?? "");
      const raw = counter?.id ? readNumber(values[counter.id]) : null;
      days.push({ personId: entry.userId, day, value: raw, note: note ?? null });
      const type = datedTypes.find((type) => type.id === entry.entryTypeId)!;
      appendRecords(entry, type.fields, itemId ?? `tracking:${type.id}`, day);
    }
  }
  const counterField = [...counters.values()].find(Boolean) ?? null;
  const kinds = new Set(challenge.items.map((item) => item.catalogItem?.kind));
  return {
    resultPresentation: challenge.trackingSettings?.results,
    resultsClosed: challenge.status === "closed",
    title: challenge.title,
    noun: kinds.size === 1 && kinds.has("film") ? "film" : kinds.size === 1 && kinds.has("book") ? "book" : challenge.recipeKey === "tables" ? "place" : "item",
    people: challenge.participants.filter((participant) => participant.userId).map((participant) => ({ id: participant.userId!, name: participant.name })),
    items: [...challenge.items.map((item) => ({
      id: item.id, title: item.title, year: item.catalogItem?.year ?? null, genre: item.catalogItem?.mainGenre ?? null,
      runtime: item.catalogItem?.runtimeMinutes ?? null, properties: textProperties(item),
    })), ...(ratings.length ? [] : datedTypes.filter((type) => type.fields.some((field) => field.type === "number")).map((type) => ({ id: `tracking:${type.id}`, title: datedTypes.length === 1 ? challenge.title : type.name })))],
    ratings,
    expectations,
    scale: { min: ratingField?.config?.min ?? 0, max: ratingField?.config?.max ?? 5 },
    scores: challenge.itemScores,
    dimensions,
    days,
    records,
    // A check-in holding a record per item is a workout: done a few times a week, not every day.
    rhythm: recordType ? "week" : "day",
    consistencyGoal: challenge.trackingSettings?.consistency,
    ended: challenge.status === "closed" || Boolean(challenge.endsOn && challenge.endsOn < today),
    counter: counterField ? { label: counterField.label, unit: counterField.config?.unit ?? null } : null,
    recordLabel: plans.map((plan) => plan.fields.map((field) => field.label).join(" × ")).join(" · "),
    recordUnit: recordField?.config?.unit ?? recordField?.label?.match(/\(([^)]+)\)\s*$/)?.[1] ?? null,
    startsOn: challenge.startsOn ?? null,
    endsOn: challenge.endsOn ?? null,
    today,
  };
}
