"use client";

import { StateButton } from "./state-button";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";

import { logRange } from "./checkin-days";
import { checkinGroups, mainGroupOf, nextGroupKey } from "./checkin-groups";
import { CheckinLog, type LogRecord } from "./checkin-log";

import { BottomSheet } from "./bottom-sheet";
import { useCatalogPropertyText } from "./catalog-views";
import { DeleteButton, DeleteConfirm } from "./dialog";
import { useGoaFormat } from "./format";
import { useLibraryName } from "./libraries";
import type { CatalogItem, ChallengeDetail, ChallengeField, Entry, EntryTypeView, FieldConfig, Id } from "./types";
import { Button, cardClass, CircleMinusIcon, cx, EmptyState, FaceEmptyState, inputClass, labelClass, Select, StatusMessage } from "./ui";
import { dateKeyInSaoPaulo, displayAnswer, findMissingRequiredField, valuesAsRecord } from "./utils";

/** The check-in and the type of record it holds — a workout and its exercise records. */
export interface SessionSpec {
  visit: EntryTypeView;
  record: EntryTypeView;
}

/** `null` for an ordinary challenge; otherwise the pair that makes "one check-in, several item records". */
export function sessionSpecOf(challenge: Pick<ChallengeDetail, "entryTypes">): SessionSpec | null {
  const record = challenge.entryTypes.find((type) => type.parentTypeId);
  const visit = record ? challenge.entryTypes.find((type) => type.id === record.parentTypeId) : null;
  return record && visit ? { visit, record } : null;
}

/** What "Save" sends: the check-in's date and own fields, and one record per row — with its id when it already exists. */
export interface SessionPayload {
  occurredOn: string;
  values: Record<Id, unknown>;
  children: Array<{ id?: Id; itemId: Id; values: Record<Id, unknown> }>;
}

export interface SessionSaveResult {
  id: Id;
  children: Array<{ id: Id; itemId: Id; values: Record<Id, unknown> }>;
}

interface SessionRow {
  key: string;
  id?: Id;
  itemId: Id | "";
  values: Record<Id, unknown>;
}

/** Match the response to the rows actually sent, even if rows changed during the request. */
function reconcileSessionRows(current: SessionRow[], sent: SessionRow[], saved: SessionSaveResult): SessionRow[] {
  const ids = new Map(sent.map((row, index) => [row.key, saved.children[index]?.id]));
  return current.map((row) => ids.has(row.key) ? { ...row, id: ids.get(row.key) } : row);
}

let rowCounter = 0;
/** What this device keeps of a check-in being logged, until it's saved whole. */
interface WorkoutDraft {
  visitId: Id | null;
  rows: Array<{ id?: Id; itemId: Id | ""; values: Record<Id, unknown> }>;
  visitValues: Record<Id, unknown>;
}

/** A stable React key for a row of the form — rows come and go, so an index would mix their inputs up. */
const newRowKey = () => `row-${(rowCounter += 1)}`;

function ratingChoices(config?: FieldConfig): number[] {
  const min = config?.min ?? 0;
  const max = config?.max ?? 5;
  const step = config?.step && config.step > 0 ? config.step : 0.5;
  const count = Math.min(41, Math.floor((max - min) / step) + 1);
  return Array.from({ length: Math.max(0, count) }, (_, index) => Number((min + index * step).toFixed(4)));
}

/** How many items the tray shows before "Show more". */
const TRAY_LIMIT = 8;
/** The picker's chips: every item, and the items with no value for the grouping property. */
const ALL_CHIP = "*";
const OTHER_CHIP = "~";

/** One field of one record, sized for a card. */
function CellInput({ field, value, disabled, id, onChange, className }: {
  field: ChallengeField; value: unknown; disabled: boolean; id: string; onChange: (value: unknown) => void; className?: string;
}) {
  const cls = className ?? inputClass;
  const t = useTranslations("entryForm");
  const tc = useTranslations("common");
  if (field.type === "number") {
    return (
      <input
        id={id} className={cls} type="number" inputMode="decimal" min={field.config?.min} max={field.config?.max}
        step={field.config?.step ?? "any"} disabled={disabled}
        value={typeof value === "number" || typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value === "" ? "" : Number(event.target.value))}
      />
    );
  }
  if (field.type === "rating") {
    return (
      <Select id={id} look="bare" className={cls} disabled={disabled} value={value === null || value === undefined ? "" : String(value)} onChange={(next) => onChange(next === "" ? "" : Number(next))}
        options={[{ value: "", label: "—" }, ...ratingChoices(field.config).map((rating) => ({ value: String(rating), label: String(rating).replace(".", ",") }))]} />
    );
  }
  if (field.type === "select") {
    return (
      <Select id={id} look="bare" className={cls} disabled={disabled} value={typeof value === "string" ? value : ""} onChange={onChange}
        options={[{ value: "", label: t("select") }, ...(field.config?.options ?? []).filter((option) => !option.archived).map((option) => ({ value: option.id ?? option.value ?? option.label, label: option.label }))]} />
    );
  }
  if (field.type === "boolean") {
    return (
      <Select id={id} look="bare" className={cls} disabled={disabled} value={value === true ? "yes" : value === false ? "no" : ""} onChange={(next) => onChange(next === "" ? "" : next === "yes")}
        options={[{ value: "", label: "—" }, { value: "yes", label: tc("yes") }, { value: "no", label: tc("no") }]} />
    );
  }
  if (field.type === "date") {
    return <input id={id} className={cls} type="date" disabled={disabled} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value)} />;
  }
  if (field.config?.multiline) {
    return <textarea id={id} className={cls} rows={2} maxLength={field.config.maxLength} disabled={disabled} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} />;
  }
  return <input id={id} className={cls} maxLength={field.config?.maxLength} disabled={disabled} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} />;
}

/** Numbers read best untouched; everything else reads the way the form showed it. */
function useShowValue() {
  const tc = useTranslations("common");
  return (field: ChallengeField, raw: unknown) => displayAnswer(field, raw, { yes: tc("yes"), no: tc("no") });
}

const numberValue = (raw: unknown): number | null => {
  if (typeof raw === "number") return raw;
  if (typeof raw === "string" && raw.trim() !== "" && !Number.isNaN(Number(raw))) return Number(raw);
  return null;
};

/** A best-so-far per numeric field of one item, read off the person's records (the check-in being edited left out). */
function bestValues(records: Iterable<Entry>, itemId: Id, fields: ChallengeField[], skipVisitId: Id | null): Map<Id, number> {
  const best = new Map<Id, number>();
  for (const record of records) {
    if (record.itemId !== itemId || (skipVisitId && record.parentEntryId === skipVisitId)) continue;
    const values = valuesAsRecord(record.values);
    for (const field of fields) {
      const value = numberValue(values[field.id as Id]);
      if (value !== null && (!best.has(field.id as Id) || value > (best.get(field.id as Id) as number))) best.set(field.id as Id, value);
    }
  }
  return best;
}

/**
 * A number with − / + on either side. Empty, the first tap takes last time's number (shown as the placeholder),
 * so "same as last time, one step heavier" is two taps; after that each tap moves one step.
 */
function NumberStepper({ id, field, value, last, disabled, onChange }: {
  id: string; field: ChallengeField; value: unknown; last: number | null; disabled: boolean; onChange: (value: unknown) => void;
}) {
  const t = useTranslations("sessionLog");
  const nf = useFormatter();
  const step = field.config?.step && field.config.step > 0 ? field.config.step : 1;
  const min = field.config?.min;
  const max = field.config?.max;
  const current = numberValue(value);
  const clamp = (next: number) => {
    let result = Number(next.toFixed(4));
    if (min !== undefined) result = Math.max(min, result);
    if (max !== undefined) result = Math.min(max, result);
    return result;
  };
  const nudge = (direction: 1 | -1) => {
    if (current === null) onChange(clamp(last ?? (direction > 0 ? step : 0)));
    else onChange(clamp(current + direction * step));
  };
  const button = "w-10 flex-none cursor-pointer bg-[var(--wash)] text-lg text-[var(--muted)] transition hover:bg-[var(--wash-strong)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <div className="flex items-stretch overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--paper)] focus-within:border-[var(--field-focus)] focus-within:shadow-[0_0_0_2px_var(--field-halo)] transition duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)]">
      <StateButton type="button" className={button} disabled={disabled} aria-label={t("stepDown", { field: field.label })} onClick={() => nudge(-1)}>−</StateButton>
      <input
        id={id}
        className="w-full min-w-0 border-0 bg-transparent px-1 py-2 text-center text-lg tabular-nums outline-none placeholder:text-[var(--muted)]/45 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        type="number" inputMode="decimal" min={min} max={max} step={field.config?.step ?? "any"} disabled={disabled}
        placeholder={last !== null ? nf.number(last, { maximumFractionDigits: 2 }) : undefined}
        value={typeof value === "number" || typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value === "" ? "" : Number(event.target.value))}
      />
      <StateButton type="button" className={button} disabled={disabled} aria-label={t("stepUp", { field: field.label })} onClick={() => nudge(1)}>+</StateButton>
    </div>
  );
}

/**
 * A workout-style challenge on Today: the days you checked in (the same strip / month as a daily log, each day
 * showing how many items it held), and the check-in of the picked day: pick its items, then each is one row —
 * last time's numbers a tap away, its fields, a new best marked — with more items behind "+ Add". One Save.
 * How each item went over time is Results' job, not this screen's.
 */
export function SessionLog({
  challenge,
  spec,
  entries,
  userId,
  canEdit,
  unavailableMessage,
  onSave,
  onDelete,
  onAddItem,
  dayOpensSheet = false,
  personName,
}: {
  challenge: ChallengeDetail;
  spec: SessionSpec;
  entries: Entry[];
  userId: Id | undefined;
  canEdit: boolean;
  unavailableMessage?: string | null;
  onSave: (payload: SessionPayload, entry?: Entry) => Promise<SessionSaveResult>;
  onDelete?: (entryId: Id) => Promise<void>;
  /** Present for someone who may add items to the challenge — makes "New item" available in the tray. */
  onAddItem?: (title: string) => Promise<Id>;
  /** Tapping a day opens its workout in the sheet at once: no day section under the strip. */
  dayOpensSheet?: boolean;
  /** Whose workouts these are, when they aren't the viewer's own. */
  personName?: string;
}) {
  const t = useTranslations("sessionLog");
  const tf = useTranslations("entryForm");
  const tc = useTranslations("common");
  const f = useGoaFormat();
  const nf = useFormatter();
  const libraryName = useLibraryName();
  const showValue = useShowValue();
  const today = dateKeyInSaoPaulo(new Date());
  const recordFields = useMemo(() => spec.record.fields.filter((field) => field.id), [spec.record.fields]);
  const numberFields = useMemo(() => recordFields.filter((field) => field.type === "number"), [recordFields]);
  const visitFields = useMemo(() => spec.visit.fields.filter((field) => field.id), [spec.visit.fields]);
  const items = useMemo(() => [...challenge.items].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)), [challenge.items]);
  const itemTitle = (id: Id | null | undefined) => items.find((item) => item.id === id)?.title ?? "—";
  // The library item's properties (like a film's director · year), the quiet line under its name.
  const propertyText = useCatalogPropertyText();
  const itemFacts = (id: Id | null | undefined, hidden: string[] = []) => {
    const catalogItem = items.find((item) => item.id === id)?.catalogItem;
    return catalogItem ? propertyText(catalogItem as CatalogItem, hidden).join(" · ") : "";
  };
  // "Group in the check-in": the picker split by a library property (a plain list when it's off or nothing has a value).
  const picker = challenge.trackingSettings?.picker;
  const groups = useMemo(() => (picker ? checkinGroups(items, picker) : []), [items, picker]);
  const grouped = groups.some((group) => group.key !== null);
  const itemsHeading = challenge.libraries?.length === 1 ? libraryName(challenge.libraries[0]) : t("itemColumn");

  // The person's own history — a group challenge lists everyone's entries, but a log is one person's.
  const ownVisits = useMemo(
    () => entries
      .filter((entry) => entry.entryTypeId === spec.visit.id && entry.userId === userId)
      .sort((a, b) => (b.occurredOn ?? "").localeCompare(a.occurredOn ?? "") || (b.submittedAt ?? "").localeCompare(a.submittedAt ?? "")),
    [entries, spec.visit.id, userId],
  );
  const recordsByVisit = useMemo(() => {
    const map = new Map<Id, Entry[]>();
    for (const entry of entries) {
      if (entry.entryTypeId !== spec.record.id || !entry.parentEntryId || entry.userId !== userId) continue;
      const list = map.get(entry.parentEntryId) ?? [];
      list.push(entry);
      map.set(entry.parentEntryId, list);
    }
    return map;
  }, [entries, spec.record.id, userId]);
  const ownRecords = useMemo(() => [...recordsByVisit.values()].flat(), [recordsByVisit]);
  const sortedRecords = (visitId: Id) => (recordsByVisit.get(visitId) ?? []).slice().sort((a, b) => (a.submittedAt ?? "").localeCompare(b.submittedAt ?? ""));
  // A saved record without a required field was made before that field existed (a later one could never be saved
  // without it): there the field is optional, so adding "Carga 2" to the template never locks an old workout.
  const savedValues = useMemo(() => new Map([...recordsByVisit.values()].flat().map((record) => [record.id, valuesAsRecord(record.values)])), [recordsByVisit]);
  const requiredFor = (fields: ChallengeField[], saved: Record<Id, unknown> | undefined) => (saved
    ? fields.filter((field) => !field.required || !field.id || (saved[field.id] !== undefined && saved[field.id] !== null && saved[field.id] !== ""))
    : fields);
  const rowGap = (row: SessionRow) => findMissingRequiredField(requiredFor(recordFields, row.id ? savedValues.get(row.id) : undefined), row.values);
  const visitGapOf = (visit: Entry | null | undefined, values: Record<Id, unknown>) => findMissingRequiredField(requiredFor(visitFields, visit ? valuesAsRecord(visit.values) : undefined), values);

  // Newest first within a day: a day with two check-ins opens the latest.
  const visitsByDay = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const visit of ownVisits) {
      if (!visit.occurredOn) continue;
      const list = map.get(visit.occurredOn) ?? [];
      list.push(visit);
      map.set(visit.occurredOn, list);
    }
    return map;
  }, [ownVisits]);
  // What the strip shows on each day: how many items went into it.
  const logRecords = useMemo(() => {
    const map = new Map<string, LogRecord>();
    for (const [day, visits] of visitsByDay) {
      const count = visits.reduce((sum, visit) => sum + (recordsByVisit.get(visit.id)?.length ?? 0), 0);
      map.set(day, { entry: visits[0], value: count });
    }
    return map;
  }, [visitsByDay, recordsByVisit]);
  const range = useMemo(
    () => logRange({ today, startsOn: challenge.startsOn, endsOn: challenge.endsOn, loggedDays: [...visitsByDay.keys()] }),
    [today, challenge.startsOn, challenge.endsOn, visitsByDay],
  );

  /**
   * The chip the picker opens on: a saved check-in shows its own group; a new one, when groups take turns, the
   * group after the previous check-in's; otherwise everything.
   */
  function openingChip(visit: Entry | null, onDay: string): string {
    if (!grouped) return ALL_CHIP;
    const itemIdsOf = (id: Id) => (recordsByVisit.get(id) ?? []).flatMap((record) => (record.itemId ? [record.itemId] : []));
    if (visit) {
      const own = itemIdsOf(visit.id);
      if (own.length) return mainGroupOf(own, groups) ?? ALL_CHIP;
    }
    if (!picker?.rotate) return ALL_CHIP;
    const previous = ownVisits.find((candidate) => candidate.id !== visit?.id && (candidate.occurredOn ?? "") <= onDay && itemIdsOf(candidate.id).length);
    return nextGroupKey(groups, previous ? itemIdsOf(previous.id) : null) ?? ALL_CHIP;
  }

  const [day, setDay] = useState(today);
  const [editing, setEditing] = useState<Entry | null>(() => visitsByDay.get(today)?.[0] ?? null);
  const [chip, setChip] = useState(() => openingChip(visitsByDay.get(today)?.[0] ?? null, today));
  const [occurredOn, setOccurredOn] = useState(today);
  const [visitValues, setVisitValues] = useState<Record<Id, unknown>>(() => (editing ? valuesAsRecord(editing.values) : {}));
  const [rows, setRows] = useState<SessionRow[]>(() => (editing ? sortedRecords(editing.id).map((record) => ({ key: newRowKey(), id: record.id, itemId: record.itemId ?? "", values: valuesAsRecord(record.values) })) : []));
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  // "New item" being named in the tray. It never touches the rows until the item exists.
  const [creating, setCreating] = useState<{ title: string; busy: boolean; error: string | null } | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  // "+ Add" opened the list of items (it's folded away while there's a check-in to repeat).
  const [adding, setAdding] = useState(false);
  const newItemInput = useRef<HTMLInputElement>(null);
  const cardsRef = useRef<HTMLOListElement>(null);
  const isCreating = creating !== null;
  useEffect(() => { if (isCreating) newItemInput.current?.focus(); }, [isCreating]);
  const disabled = !canEdit;
  // Read only, the day's workouts still show under the strip; only an editable log opens the sheet straight away.
  const sheetFirst = dayOpensSheet && canEdit;

  // Which check-in the sheet holds: bumped on every load, so a save that comes back after another day was opened
  // knows it no longer speaks for what's on screen.
  const session = useRef(0);
  function load(visit: Entry | null, onDay: string) {
    session.current += 1;
    setEditing(visit);
    setChip(openingChip(visit, visit?.occurredOn ?? onDay));
    setAdding(false);
    setRemoving(false);
    setOccurredOn(visit?.occurredOn ?? onDay);
    setVisitValues(visit ? valuesAsRecord(visit.values) : {});
    setRows(visit ? sortedRecords(visit.id).map((record) => ({ key: newRowKey(), id: record.id, itemId: record.itemId ?? "", values: valuesAsRecord(record.values) })) : []);
    setError(null);
  }

  // ── Logging in the sheet, saved as you go ───────────────────────────────
  // Every change is kept on this device at once (a draft), and a moment later the rows that are complete are
  // saved for real — so a dropped connection at the gym never loses a set, and there's no Save to remember.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "incomplete" | "error">("idle");
  const saving = useRef(false);
  const retry = useRef(false);
  // A change made by loading or adopting a check-in, not by the person — nothing to save.
  const skipNextChange = useRef(true);
  const latest = useRef({ rows, visitValues, editing, occurredOn, day });
  useEffect(() => { latest.current = { rows, visitValues, editing, occurredOn, day }; });

  const draftKey = (onDay: string) => `goa.workout.${challenge.id}.${onDay}`;
  /** A draft naming a check-in that is on another day. */
  function draftOfOtherDay(draft: WorkoutDraft | null, onDay: string): boolean {
    if (!draft?.visitId) return false;
    const visit = ownVisits.find((candidate) => candidate.id === draft.visitId);
    return Boolean(visit?.occurredOn && visit.occurredOn !== onDay);
  }
  function readDraft(onDay: string): WorkoutDraft | null {
    try {
      const raw = window.localStorage.getItem(draftKey(onDay));
      return raw ? (JSON.parse(raw) as WorkoutDraft) : null;
    } catch {
      return null;
    }
  }
  function writeDraft(onDay: string, draft: WorkoutDraft) {
    try { window.localStorage.setItem(draftKey(onDay), JSON.stringify(draft)); } catch { /* storage refused: the server save still runs */ }
    markDraft(onDay, draft.rows.length);
  }
  function clearDraft(onDay: string) {
    try { window.localStorage.removeItem(draftKey(onDay)); } catch { /* nothing to clear */ }
    markDraft(onDay, 0);
  }
  // The days holding a draft with sets in it, for the strip's yellow. Read from this device once mounted.
  const [draftDays, setDraftDays] = useState<ReadonlyMap<string, number>>(() => new Map());
  function markDraft(onDay: string, count: number) {
    setDraftDays((current) => {
      if ((current.get(onDay) ?? 0) === count) return current;
      const next = new Map(current);
      if (count > 0) next.set(onDay, count); else next.delete(onDay);
      return next;
    });
  }
  useEffect(() => {
    const prefix = `goa.workout.${challenge.id}.`;
    const found = new Map<string, number>();
    try {
      for (let index = 0; index < window.localStorage.length; index += 1) {
        const key = window.localStorage.key(index);
        if (!key?.startsWith(prefix)) continue;
        const draft = JSON.parse(window.localStorage.getItem(key) ?? "null") as WorkoutDraft | null;
        const onDay = key.slice(prefix.length);
        // A draft tied to a check-in of another day was written into the wrong day (see autosave): it could never
        // open or save, so it goes.
        if (draftOfOtherDay(draft, onDay)) { window.localStorage.removeItem(key); index -= 1; continue; }
        if (draft?.rows?.length) found.set(onDay, draft.rows.length);
      }
    } catch { /* storage refused: no drafts to show */ }
    setDraftDays(found);
    // Once per challenge, with the check-ins it opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [challenge.id]);

  async function autosave() {
    if (!canEdit) return;
    if (saving.current) { retry.current = true; return; }
    const { rows: current, visitValues: values, editing: visit, occurredOn: on, day: onDay } = latest.current;
    const token = session.current;
    if (!current.length) { setSaveState("idle"); return; }
    const complete = current.filter((row) => row.itemId && !rowGap(row));
    if (!complete.length || visitGapOf(visit, values)) { setSaveState("incomplete"); return; }
    saving.current = true;
    setSaveState("saving");
    try {
      const target = on || onDay;
      const saved = await onSave({
        occurredOn: target,
        values,
        children: complete.map((row) => ({ ...(row.id ? { id: row.id } : {}), itemId: row.itemId as Id, values: row.values })),
      }, visit ?? undefined);
      const allSaved = complete.length === current.length;
      // Another day was opened while this saved (the sheet closed, then a tap on yesterday): what came back belongs
      // to the day it was typed on, never to the one now on screen. Reopening the same check-in still adopts it.
      const sameCheckin = session.current === token
        || (latest.current.day === onDay && (latest.current.editing?.id ?? null) === (visit?.id ?? null));
      if (!sameCheckin) {
        if (allSaved) clearDraft(onDay);
        else writeDraft(onDay, { visitId: saved.id, rows: reconcileSessionRows(current, complete, saved), visitValues: values });
        return;
      }
      // Learn identities before releasing the save lock. A timer or Done tap
      // queued during this request must PATCH this workout, never POST another.
      const changed = latest.current.rows !== current || latest.current.visitValues !== values;
      const nextRows = reconcileSessionRows(latest.current.rows, complete, saved);
      if (changed) retry.current = true;
      const savedVisit: Entry = { ...visit, id: saved.id, entryTypeId: spec.visit.id, userId, occurredOn: target, values };
      latest.current = { ...latest.current, editing: savedVisit, rows: nextRows };
      skipNextChange.current = true;
      setEditing(savedVisit);
      setRows(nextRows);
      setSaveState(allSaved ? "saved" : "incomplete");
      if (allSaved && !changed) clearDraft(onDay);
      else writeDraft(onDay, { visitId: saved.id, rows: nextRows, visitValues: latest.current.visitValues });
    } catch (cause) {
      setSaveState("error");
      setError(f.error(cause));
    } finally {
      saving.current = false;
      if (retry.current) {
        retry.current = false;
        void autosave();
      }
    }
  }

  // Each change: kept on the device now, saved for real a moment after the typing stops.
  useEffect(() => {
    if (!sheetOpen) return;
    if (skipNextChange.current) { skipNextChange.current = false; return; }
    writeDraft(day, { visitId: editing?.id ?? null, rows: rows.map(({ id, itemId, values }) => ({ id, itemId, values })), visitValues });
    const timer = window.setTimeout(() => { void autosave(); }, 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, visitValues]);

  /** Opens the sheet on a check-in (or a new one), with whatever this device kept of it. */
  function openSheet(visit: Entry | null, onDay = day) {
    skipNextChange.current = true;
    load(visit, onDay);
    const draft = readDraft(onDay);
    if (draftOfOtherDay(draft, onDay)) clearDraft(onDay);
    else if (draft && draft.visitId === (visit?.id ?? null)) {
      skipNextChange.current = false;
      setRows(draft.rows.map((row) => ({ ...row, key: newRowKey() })));
      setVisitValues(draft.visitValues);
    }
    setSaveState(visit ? "saved" : "idle");
    setSheetOpen(true);
  }

  function closeSheet() {
    setSheetOpen(false);
    // Whatever was typed last gets its save now rather than waiting for the timer.
    void autosave();
  }

  function selectDay(next: string) {
    setDay(next);
    setCreating(null);
    load(visitsByDay.get(next)?.[0] ?? null, next);
  }

  function focusCard(itemId: Id) {
    const card = cardsRef.current?.querySelector<HTMLElement>(`[data-item="${itemId}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
    card?.querySelector<HTMLElement>("input, select, textarea")?.focus({ preventScroll: true });
  }

  /** The tray is a toggle: tapping an item in the check-in takes it (and its card) back out. */
  function toggleItemRow(itemId: Id) {
    if (rows.some((row) => row.itemId === itemId)) {
      setRows((current) => current.filter((row) => row.itemId !== itemId));
      return;
    }
    addItemRow(itemId);
  }

  /** "Add all of push": every item of the group not yet in the check-in, then on to logging them. */
  function addAllItems(itemIds: Id[]) {
    const missing = itemIds.filter((id) => !rows.some((row) => row.itemId === id));
    if (!missing.length) return;
    setRows((current) => [...current, ...missing.map((itemId) => ({ key: newRowKey(), itemId, values: {} }))]);
    setAdding(false);
    setError(null);
    requestAnimationFrame(() => focusCard(missing[0]));
  }

  const startCreating = () => setCreating({ title: "", busy: false, error: null });

  function addItemRow(itemId: Id) {
    if (rows.some((row) => row.itemId === itemId)) { focusCard(itemId); return; }
    setRows((current) => [...current, { key: newRowKey(), itemId, values: {} }]);
    setError(null);
    requestAnimationFrame(() => focusCard(itemId));
  }

  async function createItem() {
    if (!creating || !onAddItem) return;
    const title = creating.title.trim();
    if (!title) return;
    const existing = items.find((item) => item.title.trim().toLowerCase() === title.toLowerCase());
    if (existing) { setCreating(null); addItemRow(existing.id); return; }
    setCreating({ ...creating, busy: true, error: null });
    try {
      const itemId = await onAddItem(title);
      setCreating(null);
      addItemRow(itemId);
    } catch (cause) {
      setCreating((current) => (current ? { ...current, busy: false, error: f.error(cause) } : current));
    }
  }

  function patchRow(key: string, patch: Partial<SessionRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  /** The most recent record of an item before the check-in being edited: what each field's change is measured against. */
  function lastRecordFor(itemId: Id): { values: Record<Id, unknown> } | null {
    let latest: Entry | null = null;
    for (const [visitId, records] of recordsByVisit) {
      if (visitId === editing?.id) continue;
      for (const record of records) {
        if (record.itemId !== itemId) continue;
        if ((record.occurredOn ?? "") > occurredOn) continue;
        if (!latest || (record.occurredOn ?? "") > (latest.occurredOn ?? "")) latest = record;
      }
    }
    if (!latest) return null;
    return { values: valuesAsRecord(latest.values) };
  }

  // How many of your check-ins each item was in — the tray lists the usual ones first.
  const usage = useMemo(() => {
    const visitsOf = new Map<Id, Set<Id>>();
    for (const record of ownRecords) {
      if (!record.itemId || !record.parentEntryId) continue;
      const set = visitsOf.get(record.itemId) ?? new Set<Id>();
      set.add(record.parentEntryId);
      visitsOf.set(record.itemId, set);
    }
    return new Map([...visitsOf].map(([itemId, visits]) => [itemId, visits.size]));
  }, [ownRecords]);
  // The tray lists the items used most first, so the usual ones are always at hand.
  const trayItems = useMemo(
    () => [...items].sort((a, b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0) || (a.position ?? 0) - (b.position ?? 0)),
    [items, usage],
  );
  // The usual ones first; the rest behind "Show more". Whatever is already in this check-in stays in view
  // so it can be tapped back out.
  const picked = new Set(rows.map((row) => row.itemId));
  // A group's chip lists all of its items, in list order; "All" keeps the usual-first list.
  const chipGroup = grouped && chip !== ALL_CHIP ? groups.find((group) => (group.key ?? OTHER_CHIP) === chip) : undefined;
  const chipItems = chipGroup ? items.filter((item) => chipGroup.itemIds.includes(item.id)) : null;
  const chipMissing = chipGroup ? chipGroup.itemIds.filter((id) => !picked.has(id)) : [];
  const visibleTray = chipItems ?? (trayOpen ? trayItems : trayItems.filter((item, index) => index < TRAY_LIMIT || picked.has(item.id)));
  const hiddenTrayCount = chipItems ? 0 : trayItems.length - visibleTray.length;

  if (!items.length && !onAddItem) return <EmptyState title={t("noItems")} />;

  const dayVisits = visitsByDay.get(day) ?? [];
  // A check-in started on this device but not saved yet (its items still missing a number).
  const draftWaiting = !sheetOpen && !dayVisits.length && Boolean(readDraft(day)?.rows.length);
  // What the draft still needs, said plainly: "Supino · Repetições".
  const firstGap = rows.map((row) => ({ row, missing: rowGap(row) })).find((candidate) => candidate.missing);
  const visitGap = visitGapOf(editing, visitValues);
  const missingText = firstGap?.missing ? `${itemTitle(firstGap.row.itemId)} · ${firstGap.missing.label}` : visitGap?.label ?? "";
  // One thing at a time: an empty check-in starts by picking its items; once it has some, more wait behind "+ Add".
  const showTray = adding || !rows.length;
  const lastNumber = (last: { values: Record<Id, unknown> } | null, field: ChallengeField) => (last ? numberValue(last.values[field.id as Id]) : null);
  const deltaText = (field: ChallengeField, current: number, previous: number) => {
    const diff = Number((current - previous).toFixed(4));
    if (diff === 0) return { text: t("deltaSame"), tone: "same" as const };
    const value = `${nf.number(Math.abs(diff), { maximumFractionDigits: 2 })}${field.config?.unit ? ` ${field.config.unit}` : ""}`;
    return diff > 0 ? { text: t("deltaUp", { value }), tone: "up" as const } : { text: t("deltaDown", { value }), tone: "down" as const };
  };

  return (
    <div className="space-y-6">
      <section className={cx(cardClass, "min-w-0 p-5 sm:p-7")}>
        <CheckinLog
          personName={personName}
          from={range.from}
          to={range.to}
          today={today}
          deadline={challenge.endsOn ?? null}
          records={logRecords}
          selectedDay={day}
          drafts={draftDays}
          onSelectDay={sheetFirst ? (next) => { selectDay(next); openSheet(visitsByDay.get(next)?.[0] ?? null, next); } : selectDay}
          // With the sheet first, nothing sits under the strip (the strip itself opens the day).
          formOpen={sheetFirst ? false : undefined}
          onFormOpen={sheetFirst ? () => undefined : undefined}
          canEdit={canEdit}
          unavailableMessage={unavailableMessage}
          openEnded={!challenge.startsOn && !challenge.endsOn}
          streakBy="week"
          dayAction={canEdit && !dayVisits.length ? <StateButton
            type="button"
            onClick={() => openSheet(null)}
            aria-label={day === today ? t("logToday") : t("logOnDay", { date: f.date(day, { day: "numeric", month: "short" }) })}
            title={day === today ? t("logToday") : t("logOnDay", { date: f.date(day, { day: "numeric", month: "short" }) })}
            className="grid h-11 w-11 flex-none cursor-pointer place-items-center rounded-full bg-[var(--main)] text-white shadow-[var(--elevate-1)] transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
          </StateButton> : undefined}
        >
          {/* The picked day: what's been logged, and one clear way in. Logging itself happens in the sheet. */}
          <div className="space-y-3">
            {!dayVisits.length && !draftWaiting ? <FaceEmptyState title={t("emptyAnswers")} compact /> : null}
            {dayVisits.slice().reverse().map((visit, index) => {
              const records = sortedRecords(visit.id);
              // One card per workout, the whole of it a way back in: no button to hunt for.
              const body = (
                <>
                  {dayVisits.length > 1 ? <span className="mb-3 block text-xs text-[var(--muted)]">{t("visitNumbered", { number: index + 1 })}</span> : null}
                  {/* One shared name column (subgrid): as wide as the longest name, never squeezing the values under
                      12rem; a name past that is cut with "…" on one line. */}
                  <span className="block divide-y divide-[var(--line)] lg:grid lg:grid-cols-[minmax(0,max-content)_minmax(12rem,1fr)] lg:gap-x-6">
                    {records.map((record) => {
                      const values = valuesAsRecord(record.values);
                      return <span key={record.id} className="block py-4 first:pt-0 last:pb-0 lg:col-span-2 lg:grid lg:grid-cols-subgrid lg:items-start">
                        <span className="block min-w-0">
                          <strong className="block truncate text-[15px] font-medium tracking-[-0.01em] text-[var(--ink)]" title={itemTitle(record.itemId)}>{itemTitle(record.itemId)}</strong>
                          {itemFacts(record.itemId) ? <span className="mt-0.5 block truncate text-xs text-[var(--muted)]" title={itemFacts(record.itemId)}>{itemFacts(record.itemId)}</span> : null}
                        </span>
                        <span className="mt-3 flex min-w-0 flex-wrap gap-x-7 gap-y-3 lg:mt-0">
                          {recordFields.map((field) => {
                            const raw = values[field.id as Id];
                            if (raw === undefined || raw === null || raw === "") return null;
                            const number = numberValue(raw);
                            const value = number !== null ? `${nf.number(number, { maximumFractionDigits: 2 })}${field.config?.unit ? ` ${field.config.unit}` : ""}` : showValue(field, raw);
                            return <span key={field.id} className={cx("flex min-w-0 max-w-full flex-col gap-0.5 break-words", field.type === "text" ? "basis-full lg:min-w-32 lg:basis-40 lg:flex-1" : "min-w-16")}>
                              <span className="text-[11px] leading-4 text-[var(--muted)]">{field.label}</span>
                              <span className={cx("text-[var(--ink)]", field.type === "text" ? "text-sm leading-relaxed" : "text-lg font-medium leading-6 tabular-nums")}>{value}</span>
                            </span>;
                          })}
                        </span>
                      </span>;
                    })}
                  </span>
                </>
              );
              const shell = "block w-full rounded-2xl border border-[var(--line)] bg-[var(--wash)] p-4 text-left sm:p-5";
              return canEdit ? (
                <StateButton key={visit.id} type="button" onClick={() => openSheet(visit)} aria-label={t("openVisit")} className={cx(shell, "cursor-pointer transition hover:opacity-75 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25")}>
                  {body}
                </StateButton>
              ) : (
                <div key={visit.id} className={shell}>{body}</div>
              );
            })}
            {draftWaiting ? (
              <StateButton type="button" onClick={() => openSheet(null)} className="w-full cursor-pointer rounded-2xl border border-dashed border-[var(--warn-line)] bg-[var(--warn-soft)] px-4 py-3 text-left text-sm text-[var(--warn)]">
                {t("draftWaiting")}
              </StateButton>
            ) : null}
            {!canEdit && unavailableMessage ? <p className="goa-unavailable rounded-xl border border-[var(--line)] bg-[var(--wash)] px-4 py-3 text-sm leading-6 text-[var(--muted)]">{unavailableMessage}</p> : null}
          </div>
        </CheckinLog>
      </section>

      {sheetOpen ? (
        <BottomSheet
          tall
          wide
          title={day === today ? t("sheetToday") : t("sheetOnDay", { date: f.date(day, { day: "numeric", month: "short" }) })}
          onClose={closeSheet}
          // The bar stays at the sheet's bottom, under what scrolls, clear of the phone's home area.
          footer={
            <div className="grid auto-cols-fr grid-flow-col items-center gap-3">
              {editing && onDelete ? <DeleteButton open={removing} onClick={() => setRemoving((open) => !open)} /> : null}
              <Button className="w-full" onClick={closeSheet}>{t("done")}</Button>
            </div>
          }
        >
          {/* One even rhythm: status, today's items, the rest to pick from, the check-in's own fields. */}
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-3">
              {/* Saving happens on its own: this line says where it stands. */}
              <p className={cx("flex min-w-0 items-center gap-2 text-xs", saveState === "error" ? "text-[var(--danger)]" : saveState === "incomplete" ? "text-[var(--warn)]" : "text-[var(--muted)]")} role="status" aria-live="polite">
                <span className={cx("h-2 w-2 flex-none rounded-full", saveState === "saved" ? "bg-[var(--ok)]" : saveState === "saving" ? "animate-pulse bg-[var(--main)]" : saveState === "error" ? "bg-[var(--danger)]" : saveState === "incomplete" ? "bg-[var(--warn)]" : "bg-[var(--line)]")} aria-hidden="true" />
                <span className="min-w-0">{saveState === "saving" ? t("autoSaving") : saveState === "saved" ? t("autoSaved") : saveState === "error" ? t("autoError") : saveState === "incomplete" ? t("autoDraft", { what: missingText }) : t("autoIdle")}</span>
              </p>
            </div>
            {saveState === "error" && error ? <StatusMessage error={error} /> : null}
          {rows.length ? (
            <ol ref={cardsRef} className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)] px-4">
              {rows.map((row) => {
                const last = row.itemId ? lastRecordFor(row.itemId) : null;
                const best = row.itemId ? bestValues(ownRecords, row.itemId, recordFields.filter((field) => field.type === "number" || field.type === "rating"), editing?.id ?? null) : new Map<Id, number>();
                const newBests = recordFields.filter((field) => {
                  const value = numberValue(row.values[field.id as Id]);
                  const previous = best.get(field.id as Id);
                  return value !== null && previous !== undefined && value > previous;
                });
                return (
                  <li key={row.key} data-item={row.itemId} className="py-4">
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <span className="min-w-0">
                        <strong className="block truncate text-[15px] font-medium">{itemTitle(row.itemId)}</strong>
                        {itemFacts(row.itemId) ? <span className="mt-0.5 block truncate text-xs text-[var(--muted)]">{itemFacts(row.itemId)}</span> : null}
                      </span>
                      <StateButton type="button" disabled={disabled} aria-label={t("removeRow", { item: itemTitle(row.itemId) })} title={t("removeRow", { item: itemTitle(row.itemId) })} onClick={() => setRows((current) => current.filter((candidate) => candidate.key !== row.key))} className="-mr-1.5 grid h-8 w-8 flex-none cursor-pointer place-items-center rounded-lg text-[var(--muted)] transition hover:text-[var(--danger)] disabled:cursor-not-allowed disabled:opacity-25">
                        <CircleMinusIcon className="h-4 w-4" />
                      </StateButton>
                    </div>
                    <div className="mt-3 grid grid-cols-2 items-start gap-2.5 [&>*:last-child:nth-child(odd)]:col-span-2 sm:flex sm:flex-wrap sm:gap-3">
                      {recordFields.map((field) => {
                        const id = `${row.key}-${field.id}`;
                        const current = numberValue(row.values[field.id as Id]);
                        const previous = lastNumber(last, field);
                        const delta = field.type === "number" && current !== null && previous !== null ? deltaText(field, current, previous) : null;
                        return (
                          <div key={field.id} className={cx("min-w-0 sm:flex-1", field.type === "text" ? "sm:basis-full" : "sm:basis-36")}>
                            <label className="mb-1 block truncate text-[11px] font-medium text-[var(--muted)]" htmlFor={id}>
                              {field.label}{field.config?.unit ? ` (${field.config.unit})` : ""}{field.required ? <span className="ml-1 text-[var(--main-2)]" aria-label={tf("required")}>*</span> : null}
                            </label>
                            {field.type === "number" ? (
                              <NumberStepper id={id} field={field} value={row.values[field.id as Id]} last={previous} disabled={disabled} onChange={(value) => patchRow(row.key, { values: { ...row.values, [field.id as Id]: value } })} />
                            ) : (
                              <CellInput id={id} field={field} disabled={disabled} value={row.values[field.id as Id]} className={cx(inputClass, "text-base")} onChange={(value) => patchRow(row.key, { values: { ...row.values, [field.id as Id]: value } })} />
                            )}
                            {delta ? (
                              <span className={cx("mt-1 block text-[11px] tabular-nums", delta.tone === "up" ? "text-[var(--ok)]" : delta.tone === "down" ? "text-[var(--warn)]" : "text-[var(--muted)]")}>{delta.text}</span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                    {newBests.length ? (
                      <p className="mt-2.5 flex flex-wrap gap-1.5">
                        {newBests.map((field) => (
                          <span key={field.id} className="rounded-full bg-[var(--main-2)]/15 px-2.5 py-1 text-xs font-medium text-[var(--main-2)]">
                            {t("newBest", { field: field.label, value: showValue(field, best.get(field.id as Id)) })}
                          </span>
                        ))}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          ) : null}
            {showTray ? (
              // The items to pick from: one roomy row each (big enough for a thumb at the gym), the usual ones first.
              <section>
                <h3 className="mb-2 text-xs font-medium text-[var(--muted)]">{itemsHeading}</h3>
                {grouped ? (
                  <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t("groupsLabel")}>
                    {/* No "All" chip: tapping the chosen chip again lets go of it, and the whole list is back. */}
                    {groups.map((group) => ({ id: group.key ?? OTHER_CHIP, label: group.label ?? t("groupOther") })).map((option) => (
                      <StateButton key={option.id} type="button" aria-pressed={chipGroup ? chip === option.id : false} onClick={() => setChip(chipGroup && chip === option.id ? ALL_CHIP : option.id)}
                        className={cx("min-h-9 cursor-pointer rounded-full px-4 text-sm transition", chipGroup && chip === option.id ? "bg-[var(--main)] text-white" : "border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--wash)]")}>
                        {option.label}
                      </StateButton>
                    ))}
                  </div>
                ) : null}
                {chipGroup && chipMissing.length && !disabled ? (
                  // A quiet underlined word on the left, like the tools under a list (see "Dividir em grupos").
                  <div className="mb-3 flex text-xs text-[var(--muted)]">
                    <StateButton type="button" className="min-h-8 cursor-pointer underline underline-offset-4 transition hover:text-[var(--ink-strong)]" onClick={() => addAllItems(chipMissing)}>
                      {t("selectAll", { count: chipMissing.length })}
                    </StateButton>
                  </div>
                ) : null}
                <ul className="divide-y divide-[var(--line)] overflow-hidden rounded-2xl border border-[var(--line)]">
                  {visibleTray.map((item) => {
                    const inside = rows.some((row) => row.itemId === item.id);
                    const last = lastRecordFor(item.id);
                    const lastLead = last && numberFields[0] ? numberValue(last.values[numberFields[0].id as Id]) : null;
                    // A chip already says the grouping value: the line under the name leaves it out.
                    const facts = itemFacts(item.id, chipGroup && picker ? [picker.attributeKey] : []);
                    return (
                      <li key={item.id}>
                        <StateButton
                          type="button" aria-pressed={inside} disabled={disabled}
                          onClick={() => toggleItemRow(item.id)}
                          className={cx("flex min-h-14 w-full cursor-pointer items-center gap-3 px-4 text-left transition disabled:cursor-not-allowed disabled:opacity-50", inside ? "bg-[var(--main-soft)]" : "hover:bg-[var(--wash)]")}
                        >
                          <span className="min-w-0 flex-1">
                            <span className={cx("block truncate text-[15px]", inside && "font-medium text-[var(--main-strong)]")}>{item.title}</span>
                            {lastLead !== null || facts ? (
                              <span className="block truncate text-xs text-[var(--muted)]">
                                {[facts, lastLead !== null ? `${nf.number(lastLead, { maximumFractionDigits: 2 })}${numberFields[0]?.config?.unit ? ` ${numberFields[0].config.unit}` : ""}` : ""].filter(Boolean).join(" · ")}
                              </span>
                            ) : null}
                          </span>
                          <span className={cx("grid h-8 w-8 flex-none place-items-center rounded-full text-sm", inside ? "bg-[var(--check)] text-white" : "border border-[var(--line)] text-[var(--muted)]")} aria-hidden="true">{inside ? "✓" : "+"}</span>
                        </StateButton>
                      </li>
                    );
                  })}
                  {hiddenTrayCount > 0 || trayOpen ? (
                    <li>
                      <StateButton type="button" onClick={() => setTrayOpen((open) => !open)} className="flex min-h-11 w-full cursor-pointer items-center justify-center text-xs text-[var(--muted)] transition hover:text-[var(--ink-strong)]">
                        {trayOpen ? t("trayLess") : t("trayMore", { count: hiddenTrayCount })}
                      </StateButton>
                    </li>
                  ) : null}
                </ul>
                {/* A new one: the same dashed pill as "add a field". It opens a small box right here (never a second
                    modal over the sheet) with what it is, what it does, and the name to type. */}
                {onAddItem && creating ? (
                  // A soft card in the pill's place (never a second modal over the sheet): what it is, a large line to
                  // type the name on, and underneath a way out on the left and an arrow to add on the right.
                  <div className="mt-3">
                    <div className="rounded-2xl bg-[var(--wash)] px-4 py-3">
                      <p className="text-xs text-[var(--muted)]">{t("newItemPill")}</p>
                      <input
                        ref={newItemInput}
                        className="mt-2 w-full bg-transparent py-0.5 text-[15px] outline-none"
                        value={creating.title} maxLength={200} disabled={creating.busy}
                        aria-label={t("newItemPlaceholder")}
                        enterKeyHint="done"
                        onChange={(event) => setCreating({ ...creating, title: event.target.value })}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") { event.preventDefault(); void createItem(); }
                          if (event.key === "Escape") { event.preventDefault(); setCreating(null); }
                        }}
                      />
                      <div className="mt-2 flex items-center justify-between gap-3 border-t border-[var(--line)] pt-2">
                        <StateButton type="button" disabled={creating.busy} onClick={() => setCreating(null)} className="cursor-pointer text-xs text-[var(--muted)] transition hover:text-[var(--ink-strong)]">{tc("cancel")}</StateButton>
                        <StateButton
                          type="button"
                          disabled={creating.busy || !creating.title.trim()}
                          aria-label={t("newItemAdd")}
                          title={t("newItemAdd")}
                          onClick={() => void createItem()}
                          className="grid h-8 w-8 flex-none cursor-pointer place-items-center rounded-full bg-[var(--ink)] text-[var(--paper)] transition hover:bg-[var(--ink-strong)] disabled:cursor-default disabled:bg-[var(--wash-strong)] disabled:text-[var(--muted)]"
                        >
                          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 8h9M8.5 4l4 4-4 4" /></svg>
                        </StateButton>
                      </div>
                    </div>
                    {creating.error ? <div className="mt-2"><StatusMessage error={creating.error} /></div> : null}
                  </div>
                ) : onAddItem ? (
                  <StateButton
                    type="button"
                    disabled={disabled}
                    onClick={startCreating}
                    className="mt-3 flex min-h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-dashed border-[var(--line)] px-4 text-sm text-[var(--muted)] transition hover:border-[var(--main-line)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    ＋ {t("newItemPill")}
                  </StateButton>
                ) : null}
              </section>
            ) : canEdit ? (
              <StateButton type="button" disabled={disabled} aria-label={t("addRows")} title={t("addRows")} onClick={() => setAdding(true)} className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--line)] text-lg text-[var(--ink)] transition hover:border-[var(--muted)] hover:text-[var(--ink-strong)] disabled:opacity-50">
                <span aria-hidden="true">＋</span>
              </StateButton>
            ) : null}

            {visitFields.length ? (
              <div className="space-y-3">
                {visitFields.map((field) => (
                  <label className="block" key={field.id}>
                    <span className={labelClass}>{field.label}{field.required ? <span className="ml-1 text-[var(--main-2)]" aria-label={tf("required")}>*</span> : <small className="ml-2 font-light text-[var(--muted)]">{tf("optional")}</small>}</span>
                    <CellInput id={`visit-${field.id}`} field={field} disabled={disabled} value={visitValues[field.id as Id]} onChange={(value) => { setVisitValues((current) => ({ ...current, [field.id as Id]: value })); }} />
                  </label>
                ))}
              </div>
            ) : null}
          </div>
          {removing && editing && onDelete ? (
            <div className="mt-6">
              <DeleteConfirm
                body={t("deleteBody", { count: (recordsByVisit.get(editing.id) ?? []).length })}
                onConfirm={async () => {
                  await onDelete(editing.id);
                  load(null, day);
                  setSheetOpen(false);
                }}
              />
            </div>
          ) : null}
        </BottomSheet>
      ) : null}
    </div>
  );
}
