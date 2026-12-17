"use client";

import { StateButton } from "../state-button";

import { useFormatter, useTranslations } from "next-intl";
import { type FormEvent, forwardRef, Fragment, type ReactNode, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";

import { ApiError } from "../api";
import { counterField, logRange } from "../checkin-days";
import { CheckinLog, type LogCounter, type LogRecord } from "../checkin-log";
import { useGoaFormat } from "../format";
import { useLibraryProperties } from "../property-inputs";
import { useDoneItems } from "../use-done-items";
import { RatingSlider } from "../rating-slider";
import { isSealed, RevealPanel, sealedRatingType } from "../reveal";
import { ChallengeResults, useChallengeStory, usePreviewStory } from "../story/for-challenge";
import { StoryView } from "../story/view";
import { DownloadPagesButton } from "../story/pages";
import { ChallengeDock } from "../bottom-dock";
import dynamic from "next/dynamic";
import { SharedGlyph } from "../shared-responses";
import { SessionLog, type SessionPayload, type SessionSaveResult, sessionSpecOf } from "../session-log";
import { challengeShowcaseBlocks, hasShowcaseContent, ShowcaseView } from "../showcase-view";
import { ChallengeCoverRules, visibleRuleSections } from "../rules";
import { instantToDateKey } from "../schedule";
import { ConfirmDialog, Dialog, ModalActions } from "../dialog";
import type {
  CatalogAttributeValue,
  ChallengeDetail,
  ChallengeField,
  ChallengeItem,
  ChallengeItemInput,
  ChallengeLibraryRef,
  Entry,
  EntryPurpose,
  EntryTypeView,
  FieldConfig,
  Id,
  Member,
  Metric,
  ParticipantTab,
  User,
} from "../types";
import { AddItemsDialog } from "../cine-items";
import type { CatalogScope } from "../libraries";
import { ItemEditorDialog } from "./admin";
import {
  ArrowRightIcon,
  AvatarMark,
  BackButton,
  Button,
  cardClass,
  ChallengeStatusBadge,
  CommentText,
  cx,
  CircleCheckIcon,
  EmptyState,
  FaceEmptyState,
  inputClass,
  labelClass,
  sectionLabelClass,
  SearchField,
  Select,
  SlidersIcon,
  StatusMessage,
} from "../ui";
import {
  canManage,
  shiftDateKey,
  dateKeyInSaoPaulo,
  displayAnswer,
  entryRatingReader,
  findMissingRequiredField,
  formatRuntime,
  withUnit,
  isChallengeScheduled,
  isEmptySaveADelete,
  isLivingList,
  itemIdForEntry,
  valuesAsRecord,
} from "../utils";

// Loaded when first opened: it brings the PDF's own fonts and print sheet.
const ExportModal = dynamic(() => import("../export/export-modal").then((module) => module.ExportModal), { ssr: false });

/** A saved answer is locked (closed padlock, tap to edit); while editing the padlock stands open (tap to lock it again). */
function ResponseEditIcon({ editing }: { editing: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
      {editing ? <path d="M5.5 7V5.2a2.5 2.5 0 0 1 4.9-.7" /> : <path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" />}
    </svg>
  );
}

function ratingChoices(config?: FieldConfig): number[] {
  const min = config?.min ?? 0;
  const max = config?.max ?? 5;
  const step = config?.step && config.step > 0 ? config.step : 0.5;
  const count = Math.min(41, Math.floor((max - min) / step) + 1);
  return Array.from({ length: Math.max(0, count) }, (_, index) => Number((min + index * step).toFixed(4)));
}

/**
 * On desktop one clean row of equal pills (`sm:grid-cols-11`); on a phone, where eleven pills only fit by
 * scrolling sideways, a track to drag or tap (`RatingSlider`). Tapping the picked pill (or "Clear" under the
 * slider) blanks the field, same as never having answered, which on a required field lets a re-save delete
 * the entry instead of needing a separate delete button.
 */
function RatingField({
  id,
  field,
  value,
  disabled,
  ariaLabel,
  onPick,
}: {
  id: string;
  field: ChallengeField;
  value: unknown;
  disabled: boolean;
  ariaLabel: (rating: string) => string;
  onPick: (rating: number | null) => void;
}) {
  const t = useTranslations("entryForm");
  const choices = ratingChoices(field.config);
  // `Number(null)` and `Number("")` are both 0 — without this guard, a cleared field wrongly lights up "0".
  const current = value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
  return (
    <div id={id} tabIndex={-1}>
      <div className="sm:hidden">
        <RatingSlider choices={choices} value={current} disabled={disabled} label={field.label} clearLabel={t("clearRating")} onPick={onPick} />
      </div>
      <div className="hidden grid-cols-11 gap-1.5 sm:grid">
        {choices.map((rating) => {
          const picked = current === rating;
          const text = String(rating).replace(".", ",");
          return (
            <StateButton
              key={rating}
              type="button"
              aria-pressed={picked}
              aria-label={ariaLabel(text)}
              disabled={disabled}
              onClick={() => onPick(picked ? null : rating)}
              className={cx(
                "h-11 rounded-xl border text-xs font-light tabular-nums",
                picked
                  ? "border-[var(--main)] bg-[var(--main)] text-white"
                  : "border-transparent bg-[var(--wash)] hover:border-[var(--main-line)]",
              )}
            >
              {text}
            </StateButton>
          );
        })}
      </div>
    </div>
  );
}

function MoreFieldsGlyph() {
  return (
    <svg viewBox="0 0 16 16" className="h-3 w-3" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="8" r="1.5" /><circle cx="8" cy="8" r="1.5" /><circle cx="13" cy="8" r="1.5" />
    </svg>
  );
}

const OPTIONAL_FIELD_PREVIEW = 6;

/** A small bordered pill for a secondary action — deliberately more present than an underlined word. */
const actionChipClass =
  "inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const ghostChipClass = "border-transparent bg-[var(--wash)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)]";

/** Two hanging quote marks — the "insert a quote line" affordance under a comment field. */
function QuoteGlyph() {
  return (
    <svg viewBox="0 0 16 16" className="h-3 w-3" fill="currentColor" aria-hidden="true">
      <path d="M3.5 5.5c-1.1 0-2 .9-2 2v3h3v-3H3.5c0-.55.45-1 1-1v-1zM10 5.5c-1.1 0-2 .9-2 2v3h3v-3H10c0-.55.45-1 1-1v-1z" />
    </svg>
  );
}

/** A short rule — the "insert a divider line" affordance under a comment field. */
function DividerGlyph() {
  return (
    <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M2.5 8h11" />
    </svg>
  );
}

/** Imperative handle for a combined "save everything" button above several stacked sections. */
interface DynamicEntryFormHandle {
  /** Saves this section if it's currently open for editing; a no-op (resolves `ok: true`) when it's collapsed/locked, since there's nothing to save. */
  submitIfEditing: () => Promise<{ ok: boolean }>;
  reset: () => void;
}

/**
 * What a new entry's Save button says, from what the entry is: "Check in" for a check-in with nothing to fill in,
 * "Save rating", "Mark as finished"… A saved entry's button says "Save changes" instead (see the callers).
 */
function saveLabelKey(purpose: EntryPurpose | undefined, nothingRequired: boolean): string {
  switch (purpose) {
    case "checkin": return nothingRequired ? "checkIn" : "saveCheckin";
    case "rating": return "saveRating";
    case "expectation": return "saveExpectation";
    case "completion": return "markFinished";
    case "progress": return "saveProgress";
    default: return "saveEntry";
  }
}

export const DynamicEntryForm = forwardRef<DynamicEntryFormHandle, {
  fields: ChallengeField[];
  item: ChallengeItem | null;
  entry?: Entry;
  /** What the entry is (a check-in, a rating…), so Save can say what it does. */
  purpose?: EntryPurpose;
  canEdit: boolean;
  unavailableMessage?: string | null;
  // A quiet "(read-only)" next to each field's own label instead of the usual
  // sentence banner below the form — for a state the label already explains
  // (the expectation locks once you rate; the label already says which field).
  readOnlyInline?: boolean;
  // The section's own name (e.g. "Se terminei...") — shown next to the lock
  // icon that reopens it for editing. Omit it (leaving the icon row unlabeled)
  // for a type whose own required field's label already says what it is.
  heading?: string;
  // A short note rendered under the heading, before the summary/form — e.g.
  // the visibility policy sentence for this entry type.
  note?: ReactNode;
  // An "when did it happen" date that rides with the optional fields — blank
  // means the entry is saved without a date. Owned by the caller.
  onSave: (values: Record<Id, unknown>, entry?: Entry) => Promise<void>;
  // The challenge's own zone, for reading the item's due date the way its admin set it.
  timeZone?: string;
  // Present only when this form is editing a saved entry the viewer may
  // remove. There is no delete button: clearing a required field (e.g.
  // tapping the already-picked rating again) and submitting calls this
  // instead of blocking with a "fill this in" error.
  onDelete?: () => Promise<void>;
  // Admin correction always wants the live form, never the read-only summary —
  // that IS the point of that screen. Participant answers lock after saving;
  // their Save button appears only while editing.
  alwaysEditable?: boolean;
  // When several required-field sections are stacked, a single button below
  // the whole group saves all of them — each section's own Save button would
  // just be redundant then. Validation and errors remain next to their fields.
  hideOwnSaveButton?: boolean;
  // A parent response panel can own editing and the bottom actions.
  editingOverride?: boolean;
  hideEditButton?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onReadyChange?: (ready: boolean) => void;
  // Reports every change of the open/collapsed state — the combined button
  // above uses this to know whether any section actually needs saving.
  onEditingChange?: (editing: boolean) => void;
}>(function DynamicEntryForm({
  fields,
  item,
  entry,
  purpose,
  canEdit,
  unavailableMessage,
  readOnlyInline = false,
  heading,
  note,
  timeZone,
  onSave,
  onDelete,
  alwaysEditable = false,
  hideOwnSaveButton = false,
  editingOverride,
  hideEditButton = false,
  onDirtyChange,
  onReadyChange,
  onEditingChange,
}, ref) {
  const t = useTranslations("entryForm");
  const tp = useTranslations("participant");
  const tc = useTranslations("common");
  const f = useGoaFormat();
  const [values, setValues] = useState<Record<Id, unknown>>(() => entry ? valuesAsRecord(entry.values) : {});
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // An already-answered checkpoint opens as a summary; editing is opt-in.
  const hasAnswer = (answers: Record<Id, unknown>) => fields.some((field) => field.id && answers[field.id] !== undefined && answers[field.id] !== null && answers[field.id] !== "");
  // Every field optional (a habit's check-in, "Terminei"): the entry itself is the answer, a note is extra. It can be
  // saved with nothing typed, a saved one reads as logged (locked) even with no note, and it can be removed.
  const markOnly = !fields.some((field) => field.id && field.required);
  const logged = markOnly && Boolean(entry);
  const [localEditing, setEditing] = useState(alwaysEditable || !entry || (!hasAnswer(values) && !markOnly));
  const editing = editingOverride ?? localEditing;
  // A saved answer reopens in a dialog (the lock), not in place; only this form's own lock does that.
  const [reopened, setReopened] = useState(false);
  const modal = reopened && editing && editingOverride === undefined;
  const [baseline, setBaseline] = useState(values);
  const missingRequired = findMissingRequiredField(fields, values);
  const ready = !missingRequired || isEmptySaveADelete(missingRequired, Boolean(entry), Boolean(onDelete));
  useEffect(() => { onReadyChange?.(ready); }, [ready, onReadyChange]);
  const dirty = JSON.stringify(fields.map((field) => values[field.id ?? ""] ?? "")) !== JSON.stringify(fields.map((field) => baseline[field.id ?? ""] ?? ""));
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { onEditingChange?.(editing); }, [editing, onEditingChange]);

  const optionalFields = fields.filter((field) => field.id && !field.required);
  const isBlank = (value: unknown) => value === undefined || value === null || value === "";
  const overflowOptional = optionalFields.slice(OPTIONAL_FIELD_PREVIEW);
  // Keep saved answers visible, including any beyond the initial six fields.
  const hasFilledOverflow = overflowOptional.some((field) => field.id && !isBlank(values[field.id]));
  const [showOptional, setShowOptional] = useState(hasFilledOverflow || !canEdit);
  const hiddenOptionalIds = new Set(overflowOptional.map((field) => field.id));

  function setValue(field: ChallengeField, value: unknown) {
    if (!field.id) return;
    setValues((current) => ({ ...current, [field.id as Id]: value }));
    setSuccess(null);
  }

  // Keyed by field id so an "insert marker" button can reach the exact
  // textarea it belongs to and drop the marker at the cursor, not the end.
  const textareaRefs = useRef<Record<Id, HTMLTextAreaElement | null>>({});
  // A standalone "---" line never needs blank-line isolation — it's read per
  // exact line regardless of what's around it (see `parseCommentBlocks`) — so
  // this just drops the marker on its own fresh line at the cursor.
  function insertLineMarker(field: ChallengeField, marker: string) {
    if (!field.id) return;
    const current = String(values[field.id] ?? "");
    const el = textareaRefs.current[field.id];
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const insertion = (before.length > 0 && !before.endsWith("\n") ? "\n" : "") + marker;
    const next = before + insertion + after;
    if (field.config?.maxLength && next.length > field.config.maxLength) return;
    setValue(field, next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(before.length + insertion.length, before.length + insertion.length);
    });
  }

  // A quote has to be its own paragraph (blank line on each side) for
  // `parseCommentBlocks` to read it — this wraps the current selection (or
  // just drops an empty '' to type into) and pads with blank lines only where
  // one isn't already there, so it never merges with text before or after.
  function insertQuoteWrap(field: ChallengeField) {
    if (!field.id) return;
    const current = String(values[field.id] ?? "");
    const el = textareaRefs.current[field.id];
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const before = current.slice(0, start);
    const selected = current.slice(start, end);
    const after = current.slice(end);
    const gapBefore = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const gapAfter = after === "" || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    const insertion = `${gapBefore}'${selected}'${gapAfter}`;
    const next = before + insertion + after;
    if (field.config?.maxLength && next.length > field.config.maxLength) return;
    setValue(field, next);
    requestAnimationFrame(() => {
      el?.focus();
      const cursor = before.length + gapBefore.length + 1 + selected.length;
      el?.setSelectionRange(cursor, cursor);
    });
  }

  // Returns whether it saved cleanly (or had nothing to save) — used both by
  // this form's own submit and by a combined "save everything" button above
  // several stacked sections, which calls every open section's version of
  // this in one go instead of each showing its own Save button.
  async function performSubmit(): Promise<boolean> {
    if (!canEdit || !editing || busy || deleting) return false;
    if (!dirty && !(markOnly && !entry)) return true;
    const missing = findMissingRequiredField(fields, values);
    if (missing) {
      // No separate delete button: clearing the required answer (e.g. tapping
      // the already-picked rating again) and saving removes the entry — the
      // same intent, without an extra control sitting on screen at all times.
      if (isEmptySaveADelete(missing, Boolean(entry), Boolean(onDelete))) {
        setDeleting(true);
        setError(null);
        try {
          await onDelete!();
          setBaseline(values);
          setDeleting(false);
          setEditing(true);
          setReopened(false);
          return true;
        } catch (cause) {
          setError(f.error(cause));
          setDeleting(false);
          return false;
        }
      }
      setError(t("fillField", { label: missing.label }));
      document.getElementById(`entry-field-${missing.id}`)?.focus();
      return false;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await onSave(values, entry);
      setBaseline(values);
      setSuccess(entry ? t("entryUpdated") : t("entrySaved"));
      if (!alwaysEditable) setEditing(!hasAnswer(values) && !markOnly);
      setReopened(false);
      return true;
    } catch (cause) {
      setError(f.error(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await performSubmit();
  }

  function reset() { setValues(baseline); setError(null); setSuccess(null); setEditing(false); setReopened(false); }
  useImperativeHandle(ref, () => ({
    reset,
    submitIfEditing: async () => {
      // An untouched section is not an answer. In particular, saving a guess
      // before watching must not require (or create) the actual rating.
      const answered = Object.values(values).some((value) => value !== null && value !== undefined && value !== "");
      return editing && canEdit && dirty && (entry || answered) ? { ok: await performSubmit() } : { ok: true };
    },
  }));

  if (!fields.length) {
    return <EmptyState title={t("notConfiguredTitle")} />;
  }

  // Only a saved, nonempty response has a header edit button. Save appears while
  // editing and becomes available for a changed, valid response.
  const canReopen = !hideEditButton && canEdit && (hasAnswer(baseline) || logged);

  // Removing a saved entry, once confirmed (the circle-minus beside the lock opens the question).
  async function removeLog() {
    if (!onDelete || busy || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
    } catch (cause) {
      setError(f.error(cause));
      setDeleting(false);
    }
  }
  const interactive = canEdit && editing;
  const showsButtons = canEdit && editing;
  // A response named after its one field ("Final score" over a "Final score" input) says it once:
  // the heading keeps the name (and the required mark), the field's label stays only for screen readers.
  const namedFields = fields.filter((candidate) => candidate.id);
  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const labelIsHeading = Boolean(heading) && namedFields.length === 1 && sameName(heading ?? "", namedFields[0].label);

  // A saved entry can be removed (a slip, the wrong day): from the edit dialog, beside Save, always asking first.
  const canRemove = Boolean(entry && onDelete && canEdit && !hideEditButton);
  const headerIcons = canReopen ? (
    <span className="flex flex-none items-center gap-0.5">
      <StateButton
        type="button"
        className="flex-none rounded-full p-1.5 text-[var(--muted)] transition hover:bg-[var(--wash)] hover:text-[var(--ink)]"
        aria-label={t("editAnswer")}
        aria-haspopup="dialog"
        onClick={() => { setEditing(true); setReopened(true); }}
      >
        <ResponseEditIcon editing={modal} />
      </StateButton>
    </span>
  ) : null;

  // The fields, live (being filled) or as the saved answer reads; the dialog and the page each draw their own.
  const renderFields = (live: boolean, shown: Record<Id, unknown>) => fields.map((field) => {
      if (!field.id) return null;
      if (live && !showOptional && hiddenOptionalIds.has(field.id)) return null;
      // A saved answer shows only what was written: an optional field left empty (no comment) isn't drawn at all.
      if (!field.required && !live && isBlank(field.id ? shown[field.id] : undefined)) return null;
      // The saved copy under an open dialog keeps its own ids, so the dialog's fields stay the ones a label or an error reaches.
      const id = `${live || !modal ? "entry-field" : "entry-saved"}-${field.id}`;
      const value = shown[field.id];
      const fieldId = field.id;
      return (
        <div key={field.id}>
          <label className={labelIsHeading ? "sr-only" : labelClass} htmlFor={field.type === "rating" || field.type === "boolean" ? undefined : id}>{field.label}{readOnlyInline ? <span className="ml-1 font-normal text-[var(--muted)]">{t("readOnlyInline")}</span> : null}{field.required ? <span className="ml-1 text-[var(--main-2)]" aria-label={t("required")}>*</span> : <small className="ml-2 font-light text-[var(--muted)]">{t("optional")}</small>}</label>
          {field.type === "text" && field.config?.multiline ? (
            live ? (
              <div>
                <textarea
                  ref={(el) => { textareaRefs.current[fieldId] = el; }}
                  id={id}
                  className={inputClass}
                  rows={4}
                  value={String(value ?? "")}
                  maxLength={field.config.maxLength}
                  disabled={busy}
                  onChange={(event) => setValue(field, event.target.value)}
                />
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                  <small className="text-[var(--muted)]">{t("quoteHint")}</small>
                  <div className="flex flex-none gap-1.5">
                    <StateButton type="button" className={cx(actionChipClass, ghostChipClass, "min-h-7 px-2.5 text-[11px]")} disabled={busy} onClick={() => insertQuoteWrap(field)}>
                      <QuoteGlyph />
                      {t("insertQuote")}
                    </StateButton>
                    <StateButton type="button" className={cx(actionChipClass, ghostChipClass, "min-h-7 px-2.5 text-[11px]")} disabled={busy} onClick={() => insertLineMarker(field, "---\n")}>
                      <DividerGlyph />
                      {t("insertDivider")}
                    </StateButton>
                  </div>
                </div>
              </div>
            ) : (
              <div id={id} className={cx(inputClass, "min-h-11 py-2.5")}>
                <CommentText text={String(value ?? "")} />
              </div>
            )
          ) : null}
          {field.type === "text" && !field.config?.multiline ? <input id={id} className={inputClass} value={String(value ?? "")} maxLength={field.config?.maxLength} disabled={!live || busy} onChange={(event) => setValue(field, event.target.value)} /> : null}
          {field.type === "number" ? <input id={id} className={inputClass} type="number" inputMode="decimal" min={field.config?.min} max={field.config?.max} step={field.config?.step ?? "any"} value={typeof value === "number" || typeof value === "string" ? value : ""} disabled={!live || busy} onChange={(event) => setValue(field, event.target.value === "" ? "" : Number(event.target.value))} /> : null}
          {field.type === "date" ? <input id={id} className={inputClass} type="date" value={typeof value === "string" ? value : ""} disabled={!live || busy} onChange={(event) => setValue(field, event.target.value)} /> : null}
          {field.type === "select" ? <Select id={id} value={typeof value === "string" ? value : ""} disabled={!live || busy} onChange={(next) => setValue(field, next)} options={[{ value: "", label: t("select") }, ...(field.config?.options ?? []).filter((option) => !option.archived || (option.id ?? option.value ?? option.label) === value).map((option) => ({ value: option.id ?? option.value ?? option.label, label: `${option.label}${option.archived ? ` ${t("optionArchived")}` : ""}` }))]} /> : null}
          {field.type === "boolean" ? <div id={id} className="grid grid-cols-2 gap-2" tabIndex={-1}>{[{ label: tc("yes"), value: true }, { label: tc("no"), value: false }].map((option) => <StateButton className={cx("min-h-12 rounded-xl border text-sm font-light", value === option.value ? "border-[var(--main)] bg-[var(--main-soft)] text-[var(--main-strong)]" : "border-[var(--line)] bg-[var(--paper)]")} type="button" aria-pressed={value === option.value} disabled={!live || busy} onClick={() => setValue(field, option.value)} key={option.label}>{option.label}</StateButton>)}</div> : null}
          {field.type === "rating" ? <RatingField id={id} field={field} value={value} disabled={!live || busy} ariaLabel={(rating) => t("ratingAria", { rating })} onPick={(rating) => setValue(field, rating)} /> : null}
        </div>
      );
  });

  const optionalToggle = overflowOptional.length > 0 ? (
    <StateButton type="button" className={cx(actionChipClass, ghostChipClass)} aria-expanded={showOptional} onClick={() => setShowOptional((open) => !open)}>
      <MoreFieldsGlyph />
      {showOptional ? t("showLess") : t("showMore", { count: overflowOptional.length })}
    </StateButton>
  ) : null;

  return (
    <div className={cx(!heading && headerIcons && "relative", (!interactive || modal) && "goa-answered")}>
      {heading ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className={sectionLabelClass}>
            {heading}
            {labelIsHeading && namedFields[0].required ? <span className="ml-1 text-[var(--main-2)]" aria-label={t("required")}>*</span> : null}
          </h3>
          {headerIcons}
        </div>
      ) : headerIcons ? (
        // No heading text here (the field's own label already says what this
        // is) — a dedicated row for nothing but the icons would just be a gap
        // with floating buttons, so they sit over the top-right corner
        // instead, taking no space of their own.
        <div className="absolute -top-1 right-0 z-10">{headerIcons}</div>
      ) : null}
      {note}
      <form className="space-y-5" onSubmit={handleFormSubmit} noValidate>
        {modal ? renderFields(false, baseline) : renderFields(interactive, values)}
        {interactive && !modal ? optionalToggle : null}
        {/* Logged with no note: say so, rather than drawing an empty form. */}
        {logged && (!interactive || modal) && !hasAnswer(baseline) ? <p className="flex items-center gap-2 text-sm text-[var(--muted)]"><CircleCheckIcon className="h-4 w-4 flex-none text-[var(--main)]" />{t("logged")}</p> : null}
        {modal ? null : <StatusMessage error={error} success={success} />}
        {showsButtons && !hideOwnSaveButton && !modal ? (
          <div className="flex gap-2">
            <Button type="submit" className="flex-1" disabled={!interactive || busy || deleting || (!dirty && !(markOnly && !entry)) || !ready}>{deleting ? tp("deletingEntry") : busy ? tc("saving") : entry ? t("saveChanges") : t(saveLabelKey(purpose, markOnly))}<ArrowRightIcon /></Button>
          </div>
        ) : !canEdit && !readOnlyInline ? <p className="goa-unavailable rounded-xl border border-[var(--line)] bg-[var(--wash)] px-4 py-3 text-sm leading-6 text-[var(--muted)]">{unavailableMessage ?? t("readOnly")}</p> : null}
        {item?.dueAt ? <p className="text-center text-xs text-[var(--muted)]">{t("dueAt", { date: timeZone ? f.itemDeadline(item, timeZone) ?? "" : f.dateTime(item.dueAt) })}</p> : null}
      </form>
      {modal ? (
        // Editing a saved answer: its fields in a dialog, Remove beside Save.
        <Dialog title={heading ?? t("editAnswer")} onClose={reset} busy={busy || deleting}>
          <form className="space-y-5" onSubmit={handleFormSubmit} noValidate>
            {renderFields(true, values)}
            {optionalToggle}
            <StatusMessage error={error} success={success} />
            <ModalActions className="border-t border-[var(--line)] pt-4">
              {canRemove ? <Button type="button" variant="danger" disabled={busy || deleting} onClick={() => setConfirmingRemove(true)}>{t("removeLog")}</Button> : null}
              <Button type="submit" disabled={busy || deleting || !dirty || !ready}>{deleting ? tp("deletingEntry") : busy ? tc("saving") : t("saveChanges")}</Button>
            </ModalActions>
          </form>
        </Dialog>
      ) : null}
      {confirmingRemove ? <ConfirmDialog danger title={t(purpose === "checkin" ? "removeCheckinTitle" : "removeEntryTitle")} body={t(purpose === "checkin" ? "removeCheckinBody" : "removeEntryBody")} confirmLabel={t("removeLog")} busyLabel={tp("deletingEntry")} onConfirm={async () => { await removeLog(); setConfirmingRemove(false); }} onClose={() => setConfirmingRemove(false)} /> : null}
    </div>
  );
});

export function ResultView({
  challenge,
  live = false,
  hideCompletionRate = false,
}: {
  challenge: ChallengeDetail;
  /** Seen by a participant of a running round (not a preview): an empty result reads "No numbers yet". */
  live?: boolean;
  /** The participant tab shows a dedicated "completed" card, so the completion-rate metric is redundant there. */
  hideCompletionRate?: boolean;
}) {
  const t = useTranslations("resultView");
  const f = useGoaFormat();
  const result = challenge.result;
  const solo = challenge.scope === "personal" || challenge.participants.length < 2;
  const names = solo ? [] : challenge.participants.map((participant) => participant.name);

  const dropsCompletion = (metric?: Metric | null) =>
    hideCompletionRate && metric?.operation === "completion_rate";

  const blocks = challengeShowcaseBlocks(challenge, dropsCompletion);

  if (!hasShowcaseContent(blocks)) {
    return <FaceEmptyState title={live ? t("liveEmptyTitle") : t("emptyTitle")} />;
  }

  return (
    <ShowcaseView
      dateRange={f.dateRange(challenge.startsOn, challenge.endsOn)}
      headline={result?.headline || ""}
      summary={result?.summary}
      participantNames={names}
      totalEntries={result?.totalEntries ?? null}
      blocks={blocks}
      hideThinLabel={solo}
    />
  );
}

/**
 * The challenge's outward actions, at the foot of its dark card: download the PDF log and the result images.
 * The public link is copied from the challenge's manage page (Publication), not from here.
 */
function ChallengeCardActions({ onExport, extra, end }: { onExport: () => void; extra?: ReactNode; end?: ReactNode }) {
  const te = useTranslations("exportDoc");
  return (
    <div className="mt-8 flex flex-wrap gap-2">
      {/* Opens the PDF over the challenge (a modal), not a page of its own. */}
      <StateButton
        type="button"
        onClick={onExport}
        aria-label={te("button")}
        title={te("button")}
        className="inline-flex h-10 cursor-pointer items-center justify-center rounded-full bg-[var(--spotlight-ink)] px-4 text-sm font-medium transition hover:opacity-90"
      >
        <span className="inline-flex items-center gap-2 text-[var(--spotlight)]">
          {/* A film strip represents the challenge's whole log. */}
          <svg viewBox="0 0 20 20" className="size-[18px] flex-none sm:size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="2.75" width="14" height="14.5" rx="2" />
            <path d="M6.75 2.75v14.5M13.25 2.75v14.5" />
            <path d="M3 6.25h3.75M3 10h3.75M3 13.75h3.75M13.25 6.25H17M13.25 10H17M13.25 13.75H17" strokeLinecap="round" />
          </svg>
          <span>{te("button")}</span>
        </span>
      </StateButton>
      {extra}
      {end}
    </div>
  );
}

/** The entry types a round item can receive (expectation, rating, progress…). */
export function itemEntryTypes(challenge: ChallengeDetail): EntryTypeView[] {
  if (challenge.entryTypes.length) {
    // Expectation is a pre-watch note — always render it first, above the rating.
    return challenge.entryTypes
      .filter((type) => type.targetPolicy !== "none")
      .sort((a, b) => Number(b.purpose === "expectation") - Number(a.purpose === "expectation"));
  }
  // Legacy detail payload without `entryTypes` — reconstruct from the flat fields.
  return challenge.submissionMode === "item" && challenge.fields.length
    ? [{
        id: "",
        name: "",
        semanticKey: "registro",
        purpose: "rating",
        submissionMode: "item",
        targetPolicy: "required",
        cardinality: "once_per_item",
        schedulePolicy: "while_active",
        isPrimary: true,
        fields: challenge.fields,
      }]
    : [];
}

/**
 * One answer for the whole group on one item — a final score, an agreed verdict.
 * Nobody owns it: everyone sees the same current value and who last changed it.
 * Saving sends the version this person last saw, so two people editing at once
 * never silently overwrite each other — the second one is told, shown the latest
 * value, and can decide whether their change still applies.
 */
function SharedAnswerSection({
  challenge,
  item,
  type,
  entries,
  timeZone,
  unavailableMessage,
  onSaveEntry,
  onDeleteEntry,
  onReload,
}: {
  challenge: ChallengeDetail;
  item: ChallengeItem;
  type: EntryTypeView;
  entries: Entry[];
  timeZone: string;
  /** Why this item can't take answers at all (closed round, not a participant…), before any sharing rule. */
  unavailableMessage: string | null;
  onSaveEntry: (itemId: Id | null, values: Record<Id, unknown>, entry?: Entry, occurredOn?: string | null, entryTypeId?: Id, checkpointId?: Id | null, options?: { expectedUpdatedAt?: string | null }) => Promise<void>;
  onDeleteEntry?: (entryId: Id) => Promise<void>;
  onReload?: () => Promise<void>;
}) {
  const t = useTranslations("sharedAnswers");
  const f = useGoaFormat();
  const admin = canManage(challenge.viewerRole);
  const entry = entries.find((candidate) => candidate.entryTypeId === type.id && itemIdForEntry(candidate) === item.id && candidate.answerScope === "shared");
  const [conflict, setConflict] = useState(false);
  const hasRequiredField = type.fields.some((field) => field.required);
  // There is one answer for everyone. Only a group admin who participates in this challenge can fill or edit it.
  const message = unavailableMessage ?? (!admin ? t("adminsOnly") : null);
  const canEdit = !message;

  async function save(values: Record<Id, unknown>, saved?: Entry) {
    try {
      await onSaveEntry(item.id, values, saved, undefined, type.id, undefined, { expectedUpdatedAt: saved?.updatedAt ?? null });
      setConflict(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "shared_conflict") {
        // Show the latest value (the reload swaps the form's entry) and say why the save didn't go through.
        await onReload?.();
        setConflict(true);
        throw new Error(t("conflictShort"));
      }
      throw cause;
    }
  }

  const who = entry?.lastEditedByName?.trim() || null;
  return (
    <section className="rounded-2xl border border-[var(--main-line)] bg-[var(--main-soft)]/25 p-4 sm:p-5" aria-label={type.name}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--main-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--main-strong)]">
          <SharedGlyph />{t("badge")}
        </span>
      </div>
      {conflict ? (
        <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl border border-[var(--warn-line)] bg-[var(--warn-soft)] px-4 py-3 text-sm text-[var(--warn)]">
          <span className="flex-1 leading-6">{t("conflictBody", { name: who ?? t("someone") })}</span>
          <StateButton type="button" className="flex-none cursor-pointer text-xs underline underline-offset-2" onClick={() => setConflict(false)}>{t("dismiss")}</StateButton>
        </div>
      ) : null}
      <DynamicEntryForm
        key={`${type.id}-${item.id}-${entry?.id ?? "new"}-${entry?.updatedAt ?? ""}`}
        heading={type.name}
        alwaysEditable={!hasRequiredField}
        purpose={type.purpose}
        fields={type.fields}
        item={null}
        entry={entry}
        canEdit={canEdit}
        unavailableMessage={message}
        timeZone={timeZone}
        onSave={save}
        onDelete={entry && canEdit && onDeleteEntry ? () => onDeleteEntry(entry.id) : undefined}
      />
      <p className="mt-4 border-t border-[var(--main-line)]/60 pt-3 text-[11px] leading-5 text-[var(--muted)]">
        {entry
          ? (who ? t("lastEdited", { name: who, when: f.dateTime(entry.updatedAt) }) : t("lastEditedAnon", { when: f.dateTime(entry.updatedAt) }))
          : t("notFilled")}
      </p>
    </section>
  );
}

/**
 * One item, one or more forms. Cine Curadoria stacks an "Expectativa" form (which
 * locks once the film is rated) above the "Avaliação"; a reading club stacks
 * progress / completion / rating. A plain Cine round renders a single form.
 */

/** What an item offers a count's goal: its page count and its other properties. */
type GoalSource = { pageCount?: number | null; kind?: string | null; attributes?: CatalogAttributeValue[] } | null | undefined;

/** A number property of the item, by key: `page_count` or one of its library's properties. */
function itemNumber(item: GoalSource, key: string): number | null {
  if (key === "page_count") return item?.pageCount ?? null;
  const value = item?.attributes?.find((attribute) => attribute.key === key)?.value;
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * Where a count's road ends: its own goal (a fixed number, or a number property of the item: a book's pages,
 * a route's distance) — or, for a field saved before counts had settings, the old rule: a book's page count
 * when the field is its pages. `book`: it speaks in pages; `perItem`: the goal comes from each item, so every
 * item has its own road.
 */
function countGoal(field: ChallengeField, item: GoalSource): { total: number | null; book: boolean; perItem: boolean } {
  const goal = field.config?.count?.goal;
  if (field.config?.count) {
    if (!goal) return { total: null, book: false, perItem: false };
    return "from" in goal
      ? { total: itemNumber(item, goal.from), book: goal.from === "page_count", perItem: true }
      : { total: goal.value, book: false, perItem: false };
  }
  const pageCount = item?.pageCount ?? null;
  const legacyBook = Boolean(pageCount) && (field.key === "paginas" || item?.kind === "book");
  return { total: legacyBook ? pageCount : null, book: legacyBook, perItem: legacyBook };
}

function ItemEntryPanel({
  challenge,
  item,
  entries,
  ownEntries,
  timeZone,
  onReload,
  occurredOn,
  today,
  unavailableMessage,
  canEdit,
  checkpointId,
  onSaveEntry,
  onDeleteEntry,
  skipTypeId,
}: {
  challenge: ChallengeDetail;
  item: ChallengeItem;
  entries: Entry[];
  ownEntries: Entry[];
  timeZone: string;
  onReload?: () => Promise<void>;
  // "" when the participant left the (optional) date blank; `today` is the
  // fallback for the day-keyed forms that still require one.
  occurredOn: string;
  // When a prominent date picker is already on screen (a per-day round), the
  // per-form optional date is skipped so there is only one control.
  today: string;
  unavailableMessage: string | null;
  canEdit: boolean;
  // The session this item is being logged against — "filme X na sessão Y".
  checkpointId?: Id | null;
  onSaveEntry: (itemId: Id | null, values: Record<Id, unknown>, entry?: Entry, occurredOn?: string | null, entryTypeId?: Id, checkpointId?: Id | null, options?: { expectedUpdatedAt?: string | null }) => Promise<void>;
  // Present only while the round is active and the viewer may remove entries.
  onDeleteEntry?: (entryId: Id) => Promise<void>;
  // A type the check-in log above already edits (a book's daily pages) — left out here.
  skipTypeId?: Id | null;
}) {
  const t = useTranslations("participant");
  const tc = useTranslations("common");
  const f = useGoaFormat();
  const tv = useTranslations("visibility");
  const tEntry = useTranslations("entryForm");
  // Individual answers first, each person's own; the group's shared ones follow.
  const allTypes = itemEntryTypes(challenge);
  const ownTypes = allTypes.filter((type) => type.answerScope !== "shared");
  const types = skipTypeId ? ownTypes.filter((type) => type.id !== skipTypeId) : ownTypes;
  const sharedTypes = allTypes.filter((type) => type.answerScope === "shared");
  const entryForType = (type: EntryTypeView) => {
    const perDay = type.cardinality === "once_per_item_day";
    return ownEntries.find((candidate) =>
      itemIdForEntry(candidate) === item.id
      && (candidate.entryTypeId ?? "") === type.id
      && (!perDay || candidate.occurredOn === (occurredOn || today)));
  };
  const filled = (type: EntryTypeView, values: Record<Id, unknown>) => type.fields.some((field) => field.id && values[field.id] !== undefined && values[field.id] !== null && values[field.id] !== "");
  const initialSavedTypes = () => new Set(types.filter((type) => filled(type, valuesAsRecord(entryForType(type)?.values ?? {}))).map((type) => type.id));
  const [savedTypes, setSavedTypes] = useState(initialSavedTypes);
  const savedTypesRef = useRef(savedTypes);
  function markSaved(type: EntryTypeView, values: Record<Id, unknown>) {
    const next = new Set(savedTypesRef.current);
    if (filled(type, values)) next.add(type.id); else next.delete(type.id);
    savedTypesRef.current = next;
    setSavedTypes(next);
  }
  const [editingAll, setEditingAll] = useState(() => savedTypes.size === 0);
  const [unreadyTypes, setUnreadyTypes] = useState<Set<Id>>(new Set());
  const markReady = (id: Id, ready: boolean) => setUnreadyTypes((current) => {
    if (current.has(id) === !ready) return current;
    const next = new Set(current); if (ready) next.delete(id); else next.add(id); return next;
  });
  const formRefs = useRef(new Map<Id, DynamicEntryFormHandle | null>());
  const [dirtyTypeIds, setDirtyTypeIds] = useState<Set<Id>>(new Set());
  const [savingAll, setSavingAll] = useState(false);
  const markDirty = (id: Id, dirty: boolean) => setDirtyTypeIds((current) => {
    if (current.has(id) === dirty) return current;
    const next = new Set(current); if (dirty) next.add(id); else next.delete(id); return next;
  });
  // The one Save under the stacked forms says what it saves: the one form that changed ("Save rating"), or "Save all".
  const dirtyTypes = types.filter((type) => dirtyTypeIds.has(type.id));
  const labelType = dirtyTypes[0] ?? types.find((type) => !entryForType(type)) ?? types[0];
  const saveAllLabel = dirtyTypes.length > 1
    ? tEntry("saveAll")
    : labelType && entryForType(labelType)
      ? tEntry("saveChanges")
      : tEntry(saveLabelKey(labelType?.purpose, !labelType?.fields.some((field) => field.required)));
  const savedEntries = types.flatMap((type) => { const entry = entryForType(type); return entry ? [entry] : []; });
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removingAll, setRemovingAll] = useState(false);
  // Saved answers reopen in a dialog (the lock); the page keeps showing them, locked, underneath.
  const [modalOpen, setModalOpen] = useState(false);
  async function removeAll() {
    if (!onDeleteEntry) return;
    setRemovingAll(true);
    try {
      for (const entry of savedEntries) await onDeleteEntry(entry.id);
      for (const type of types) markSaved(type, {});
      setConfirmingRemove(false);
      setModalOpen(false);
    } finally {setRemovingAll(false);}
  }
  async function saveAll() {
    setSavingAll(true);
    try {
      const results = await Promise.all([...dirtyTypeIds].map((id) => formRefs.current.get(id)?.submitIfEditing()));
      if (results.every((result) => result?.ok)) { setEditingAll(savedTypesRef.current.size === 0); setModalOpen(false); }
    } finally {setSavingAll(false);}
  }
  function cancelAll() {
    formRefs.current.forEach((form) => form?.reset());
    setDirtyTypeIds(new Set()); setEditingAll(false); setModalOpen(false);
  }
  const attachForm = (id: Id) => (handle: DynamicEntryFormHandle | null) => { formRefs.current.set(id, handle); };
  const saveType = (type: EntryTypeView, perDay: boolean) => async (values: Record<Id, unknown>, saved?: Entry) => {
    await onSaveEntry(
      item.id, values, saved, saved ? undefined : perDay ? occurredOn || today : undefined,
      type.id || undefined, type.schedulePolicy === "checkpoint" ? checkpointId ?? null : undefined,
    );
    markSaved(type, values);
  };
  const deleteType = (type: EntryTypeView, entry: Entry) => async () => { await onDeleteEntry!(entry.id); markSaved(type, {}); };
  // The stacked forms: live or locked; `withHandles` is the set Save reaches (the page's, or the dialog's while it is open).
  const renderForms = (live: boolean, withHandles: boolean) => types.map((type) => {
        const perDay = type.cardinality === "once_per_item_day";
        const entry = entryForType(type);
        // Spell out who will see this answer before the first submit (V1 §8) — except
        // the two "the group sees it soon enough" cases, which don't need a sentence
        // of their own. The two that actually withhold the answer (only after close,
        // only you) still get one.
        const note = type.visibilityPolicy === "after_close" || type.visibilityPolicy === "author_only" || (type.visibilityPolicy === "until_reveal" && isSealed(challenge, item))
          ? <p className="mb-3 rounded-lg bg-[var(--wash)] px-3 py-2 text-xs text-[var(--muted)]">{tv(`note.${type.visibilityPolicy}`)}</p>
          : undefined;
        return (
          <div key={type.id || "registro"} id={type.id && withHandles ? `entry-type-${type.id}` : undefined}>
            <DynamicEntryForm
              key={`${type.id}-${item.id}-${perDay ? occurredOn || today : "fixed"}-${entry?.id ?? "new"}${withHandles ? "" : `-saved-${entry?.updatedAt ?? ""}`}`}
              ref={withHandles ? attachForm(type.id) : undefined}
              hideOwnSaveButton
              hideEditButton
              editingOverride={live}
              onDirtyChange={withHandles ? (dirty) => markDirty(type.id, dirty) : undefined}
              onReadyChange={withHandles ? (ready) => markReady(type.id, ready) : undefined}
              note={note}
              purpose={type.purpose}
              fields={type.fields}
              item={item}
              entry={entry}
              canEdit={canEdit && !savingAll}
              unavailableMessage={unavailableMessage}
              timeZone={timeZone}
              onSave={saveType(type, perDay)}
              onDelete={entry && onDeleteEntry ? deleteType(type, entry) : undefined}
            />
          </div>
        );
      });

  return (
    <div className="space-y-6">
      {types.length ? <div className="flex items-center justify-between gap-2"><h3 className={sectionLabelClass}>{types.some((type) => type.cardinality === "once_per_item_day" || type.cardinality === "once_per_day") ? (!occurredOn || occurredOn === today ? t("yourResponseToday") : occurredOn === shiftDateKey(today,{days:-1}) ? t("yourResponseYesterday") : t("yourResponseOnDate", {date:f.date(occurredOn,{day:"numeric",month:"long"})})) : t("yourResponseTitle")}</h3><span className="ml-auto flex items-center gap-0.5">{canEdit && savedTypes.size > 0 ? <StateButton type="button" disabled={savingAll} aria-label={tEntry("editAnswer")} aria-haspopup="dialog" onClick={() => { setEditingAll(true); setModalOpen(true); }} className="rounded-full p-1.5 text-[var(--muted)] transition hover:bg-[var(--wash)] hover:text-[var(--ink)]"><ResponseEditIcon editing={modalOpen} /></StateButton> : null}</span></div> : null}
      {modalOpen ? renderForms(false, false) : renderForms(editingAll, true)}
      {types.length && canEdit && editingAll && !modalOpen ? <div className="flex gap-2 [&>*]:flex-1">
        <Button disabled={!editingAll || savingAll || removingAll || dirtyTypeIds.size === 0 || [...dirtyTypeIds].some((id) => unreadyTypes.has(id))} onClick={saveAll}>{savingAll ? tc("saving") : saveAllLabel}</Button>
      </div> : null}
      {modalOpen ? (
        <Dialog title={item.title} onClose={cancelAll} busy={savingAll || removingAll}>
          <div className="space-y-6">
            {renderForms(true, true)}
            <ModalActions className="border-t border-[var(--line)] pt-4">
              {savedEntries.length && onDeleteEntry ? <Button type="button" variant="danger" disabled={savingAll || removingAll} onClick={() => setConfirmingRemove(true)}>{tEntry("removeLog")}</Button> : null}
              <Button disabled={savingAll || removingAll || dirtyTypeIds.size === 0 || [...dirtyTypeIds].some((id) => unreadyTypes.has(id))} onClick={saveAll}>{savingAll ? tc("saving") : saveAllLabel}</Button>
            </ModalActions>
          </div>
        </Dialog>
      ) : null}
      {confirmingRemove ? <ConfirmDialog danger title={tEntry("removeItemTitle", { title: item.title })} body={tEntry("removeEntryBody")} confirmLabel={tEntry("removeLog")} busyLabel={t("deletingEntry")} onConfirm={removeAll} onClose={() => setConfirmingRemove(false)} /> : null}
      {sharedTypes.map((type) => (
        <SharedAnswerSection
          key={type.id}
          challenge={challenge}
          item={item}
          type={type}
          entries={entries}
          timeZone={timeZone}
          unavailableMessage={unavailableMessage}
          onSaveEntry={onSaveEntry}
          onDeleteEntry={onDeleteEntry}
          onReload={onReload}
        />
      ))}
    </div>
  );
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path d="M3.5 8.5 6.5 11.5 12.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A rating on a 0–5 scale as a small filled meter, the number beside it. */
function RatingBar({ value }: { value: number }) {
  const nf = useFormatter();
  return (
    <div className="flex w-6 items-center justify-end gap-2">
      <span className="flex-none text-sm font-medium tabular-nums text-[var(--ink)]">{nf.number(value, { maximumFractionDigits: 1 })}</span>
    </div>
  );
}

/**
 * The "which one am I filling?" list in the sidebar — a stack of tappable rows
 * with a numbered chip that flips to a checkmark once the entry is in. Replaces a
 * bare `<select>` so progress reads at a glance on both phone and desktop.
 */
/** A stage heading the item list: its name, its period when it has one, and its items in order. */
interface PickerGroup {
  id: Id;
  title: string;
  period: string | null;
  ids: Id[];
}

interface PickerOption {
  id: Id;
  label: string;
  done?: boolean;
  soon?: boolean;
  statusLabel?: string;
  /** Extra detail (author, genre, runtime…) — room for it opens up on wider screens. */
  meta?: string;
  /** The rating this participant gave the item, shown at the end of the row. */
  rating?: number | null;
}

function EntryPicker({
  title,
  tally,
  options,
  selectedId,
  onSelect,
  onAdd,
  onEdit,
  groups,
}: {
  title: string;
  tally?: string;
  options: PickerOption[];
  /** Stages: each one's title (and period) heads its items. `options` is already in this order. */
  groups?: PickerGroup[];
  selectedId: Id | null;
  onSelect: (id: Id) => void;
  /** A quiet "+ Add" beside the heading — there when you need it, never in the way. */
  onAdd?: () => void;
  /** The settings sliders on the picked row, to fix its details. */
  onEdit?: (id: Id) => void;
}) {
  const nf = useFormatter();
  const tCine = useTranslations("cineItems");
  const tAdmin = useTranslations("adminChallenge");
  const t = useTranslations("participant");
  // A long list gets a search: the loupe beside the heading opens it, Escape or emptying it closes it.
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const matches = (option: PickerOption) => !needle || `${option.label} ${option.meta ?? ""}`.toLocaleLowerCase().includes(needle);
  // "Add item" waits folded below the last row until you insist: at the end of the list, keep scrolling down
  // (a finger or the wheel) in one go, and it opens. A pause starts the count again, so reaching the end never does.
  const listRef = useRef<HTMLOListElement>(null);
  const addRef = useRef<HTMLLIElement>(null);
  const pull = useRef({ distance: 0, at: 0, touchY: null as number | null });
  // Open for the list as it was when pulled; adding an item (a new length) folds it away again.
  const [shownAt, setShownAt] = useState<number | null>(null);
  const addShown = !options.length || shownAt === options.length;
  /** `distance` is how far the gesture asks to scroll down (negative: up). */
  function pulled(distance: number, needed: number) {
    const list = listRef.current;
    if (!onAdd || !list) return;
    // Open: a list too short to scroll folds it when pushed back down (a longer one scrolls it away — see onScroll).
    if (addShown) {
      if (distance < -8 && list.scrollHeight <= list.clientHeight + 1) setShownAt(null);
      return;
    }
    const now = Date.now();
    const fresh = now - pull.current.at < 400;
    pull.current.at = now;
    const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
    pull.current.distance = atEnd && distance > 0 ? (fresh ? pull.current.distance : 0) + distance : 0;
    if (pull.current.distance > needed) {
      pull.current.distance = 0;
      setShownAt(options.length);
    }
  }
  // A phone's other gesture: swipe an item right to left to fix its details.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  // From ten items on, every number has the same width: 01, 02 … 10, 11.
  const digits = options.length >= 10 ? String(options.length).length : 1;
  // Opening on the item already chosen, not on the top of the list: scroll the box (never the page) to it.
  const selectedRow = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const row = selectedRow.current;
    if (!list || !row) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(0, top - (list.clientHeight - row.offsetHeight) / 2);
    }
  }, [selectedId, needle]);
  // As it opens at the end it grows below the edge, so follow it down until it's in view.
  useEffect(() => {
    if (!addShown || !options.length) return;
    const list = listRef.current;
    if (!list) return;
    const until = Date.now() + 340;
    let frame = 0;
    const follow = () => {
      list.scrollTop = list.scrollHeight;
      if (Date.now() < until) frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [addShown, options.length]);
  const shown = options.flatMap((option, index) => matches(option) ? [{ option, index }] : []);
  const renderRow = ({ option, index }: { option: PickerOption; index: number }) => {
    const active = option.id === selectedId;
    const rating = typeof option.rating === "number" ? option.rating : null;
    const caption = [option.statusLabel, option.meta].filter(Boolean).join(" · ");
    return (
      <li
        key={option.id}
        ref={active ? selectedRow : undefined}
        className="flex items-center gap-1.5"
        onTouchStart={onEdit ? (event) => { const touch = event.touches[0]; swipe.current = touch ? { x: touch.clientX, y: touch.clientY } : null; } : undefined}
        onTouchEnd={onEdit ? (event) => {
          const start = swipe.current;
          const touch = event.changedTouches[0];
          swipe.current = null;
          // Clearly sideways, right to left: a list scrolled up and down never counts.
          if (start && touch && start.x - touch.clientX > 70 && Math.abs(touch.clientY - start.y) < 30) onEdit(option.id);
        } : undefined}
      >
        <StateButton
          type="button"
          disabled={option.soon}
          aria-pressed={active}
          aria-label={`${index + 1}. ${option.label}${option.statusLabel ? ` (${option.statusLabel})` : ""}`}
          onClick={() => onSelect(option.id)}
          className={cx(
            "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-45",
            active
              ? "border-[var(--main)] bg-[var(--main-soft)]"
              : "border-[var(--line)] bg-[var(--paper)] hover:border-[var(--main-line)]",
          )}
        >
          <span
            className={cx(
              "grid h-7 w-7 flex-none place-items-center rounded-full text-xs font-medium tabular-nums",
              option.done
                ? "bg-[var(--check)] text-white"
                : active
                  ? "bg-[var(--main)] text-white"
                  : "bg-[var(--wash)] text-[var(--muted)]",
            )}
          >
            {option.done ? <CheckGlyph /> : String(index + 1).padStart(digits, "0")}
          </span>
          <span className="min-w-0 flex-1">
            <span className={cx("block truncate text-sm", active ? "font-medium text-[var(--main-strong)]" : "font-light")}>{option.label}</span>
            {option.statusLabel ? (
              <span className={cx("block truncate text-[11px] sm:hidden", option.done ? "text-[var(--ok)]" : "text-[var(--muted)]")}>{option.statusLabel}</span>
            ) : null}
            {caption ? (
              <span className={cx("hidden truncate text-[11px] sm:block", "text-[var(--muted)]")}>{caption}</span>
            ) : null}
          </span>
          {rating !== null ? (
            <span className="flex-none text-sm font-medium tabular-nums text-[var(--ink)]">{nf.number(rating, { maximumFractionDigits: 1 })}</span>
          ) : null}
        </StateButton>
        {onEdit && active ? (
          <StateButton type="button" onClick={() => onEdit(option.id)} aria-label={tAdmin("editItem")} title={tAdmin("editItem")} className="grid h-10 w-10 flex-none cursor-pointer place-items-center rounded-full text-[var(--muted)] transition hover:bg-[var(--wash)] hover:text-[var(--ink)]">
            <SlidersIcon className="h-[18px] w-[18px]" />
          </StateButton>
        ) : null}
      </li>
    );
  };
  const indexById = new Map(options.map((option, index) => [option.id, index]));
  return (
    <div>
      <div className="mb-2 flex min-h-9 items-center justify-between gap-3">
        <p className={cx(sectionLabelClass, "flex-none")}>{title}</p>
        <span className="flex min-w-0 items-center gap-2">
          {/* The tally slides left as the search opens; on a phone it steps aside to give the search the room. */}
          {tally ? <span className={cx("truncate text-xs text-[var(--muted)]", searching && "max-sm:hidden")}>{tally}</span> : null}
          {options.length > 1 ? (
            <SearchField
              open={searching}
              onOpenChange={setSearching}
              openClassName="w-[min(16rem,62vw)]"
              value={query}
              onChange={setQuery}
              placeholder={t("searchItems")}
              onEnter={() => { if (shown.length === 1 && !shown[0].option.soon) onSelect(shown[0].option.id); }}
            />
          ) : null}
        </span>
      </div>
      <section className={cx(cardClass, "p-4 sm:p-5")}>
      <ol
        ref={listRef}
        className="max-h-60 space-y-1.5 overflow-y-auto overscroll-y-contain pr-0.5"
        onWheel={(event) => pulled(event.deltaY, 260)}
        onScroll={() => {
          // Once the open row has scrolled fully out of view (below the edge), fold it — nothing on screen moves.
          const list = listRef.current;
          const add = addRef.current;
          if (!addShown || !list || !add) return;
          if (list.scrollTop + list.clientHeight > list.scrollHeight - add.offsetHeight - 6) return;
          setShownAt(null);
        }}
        onTouchStart={(event) => { pull.current.touchY = event.touches[0]?.clientY ?? null; }}
        onTouchMove={(event) => {
          const y = event.touches[0]?.clientY;
          if (y === undefined || pull.current.touchY === null) return;
          pulled(pull.current.touchY - y, 110);
          pull.current.touchY = y;
        }}
      >
        {needle && !shown.length ? <li className="py-6 text-center text-sm font-light text-[var(--muted)]">{t("searchItemsNone")}</li> : null}
        {groups ? groups.map((group) => {
          const rows = group.ids.flatMap((id) => {
            const index = indexById.get(id);
            return index === undefined || !matches(options[index]) ? [] : [{ option: options[index], index }];
          });
          // Searching hides a stage with nothing matching; otherwise every stage keeps its heading, an empty one with a smile.
          if (needle && !rows.length) return null;
          return (
            <Fragment key={`group-${group.id}`}>
              {/* The stage's name, then its period a step smaller; an empty stage is just its name. */}
              <li className="flex min-w-0 items-baseline gap-1.5 px-1 pb-0.5 pt-4 first:pt-0">
                <span className="min-w-0 truncate text-[15px] font-medium tracking-[-0.01em] text-[var(--ink)]">{group.title}</span>
                {group.period ? <span className="flex-none text-[13px] font-light text-[var(--muted)]"><span aria-hidden="true">· </span>{group.period}</span> : null}
                {group.ids.length ? null : <span className="sr-only">{t("checkpointEmpty")}</span>}
              </li>
              {rows.map(renderRow)}
            </Fragment>
          );
        }) : shown.map(renderRow)}
        {onAdd && !needle ? (
          // Folded away until pulled out (or tabbed to).
          // Opening glides; folding is instant (it only happens out of sight, or on a list too short to scroll).
          <li ref={addRef} className={cx("grid focus-within:grid-rows-[1fr] focus-within:opacity-100", addShown ? "grid-rows-[1fr] opacity-100 transition-[grid-template-rows,opacity] duration-300 ease-out" : "-mt-1.5 grid-rows-[0fr] opacity-0")}>
            <div className="min-h-0 overflow-hidden">
              <StateButton type="button" onClick={onAdd} className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl border border-dashed border-[var(--line)] px-3 py-2.5 text-left text-sm text-[var(--ink)] transition hover:border-[var(--muted)] hover:text-[var(--ink-strong)]">
                <span className="grid h-7 w-7 flex-none place-items-center rounded-full bg-[var(--wash)]" aria-hidden="true">＋</span>
                {tCine("addItemRow")}
              </StateButton>
            </div>
          </li>
        ) : null}
      </ol>
      </section>
    </div>
  );
}

/** How many items a stage card lists before "show more". */
const STAGE_PREVIEW = 6;

/**
 * Read-only schedule for round-item challenges organised into stages.
 */
function CheckpointSchedule({ challenge }: { challenge: ChallengeDetail }) {
  const tp = useTranslations("checkpointPlanner");
  const planned = useMemo(
    () =>
      [...challenge.checkpoints]
        .filter((cp) => cp.kind && cp.kind !== "day")
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    [challenge.checkpoints],
  );
  if (planned.length === 0 || challenge.showSchedule === false) return null;
  const itemsByCheckpoint = new Map<Id, ChallengeItem[]>();
  for (const item of challenge.items) {
    if (!item.checkpointId) continue;
    const list = itemsByCheckpoint.get(item.checkpointId) ?? [];
    list.push(item);
    itemsByCheckpoint.set(item.checkpointId, list);
  }

  const columns = planned.length === 1 ? 1 : planned.length >= 6 && planned.length % 3 === 0 ? 3 : 2;
  return (
    <section className="mt-5 w-full">
      <h2 className={cx("mb-3", sectionLabelClass)}>{tp("scheduleTitle")}</h2>
      {/* Cards in a row share the row's height: the tallest (an opened "Show more", a long list) sets it for all. */}
      <div className={cx("grid w-full grid-cols-1 gap-3", columns === 3 ? "sm:grid-cols-3" : columns === 2 ? "sm:grid-cols-2" : undefined)}>
        {planned.map((cp, index) => (
          <div key={cp.id} className={columns === 2 && planned.length % 2 === 1 && index === planned.length - 1 ? "sm:col-span-2" : undefined}>
          <StageCard
            stage={cp}
            items={[...(itemsByCheckpoint.get(cp.id) ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))}
          />
          </div>
        ))}
      </div>
    </section>
  );
}

function StageCard({ stage, items }: { stage: ChallengeItem; items: ChallengeItem[] }) {
  const t = useTranslations("participant");
  const tp = useTranslations("checkpointPlanner");
  const f = useGoaFormat();
  const [open, setOpen] = useState(false);
  const shown = open ? items : items.slice(0, STAGE_PREVIEW);
  return (
    <article
      className="h-full rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 opacity-70"
    >
      {/* An empty stage is just its name. */}
      <strong className="block min-w-0 text-sm">{stage.title}</strong>
      {items.length ? null : <span className="sr-only">{t("checkpointEmpty")}</span>}
      {items.length ? (
        <>
          <ul className="mt-2 space-y-1 text-sm">
            {shown.map((item) => (
              <li key={item.id}>
                <span className="block truncate">
                  {item.title}
                </span>
                {item.catalogItem?.scheduledAt ? <small className="block truncate text-xs text-[var(--muted)]">{f.eventWhen(item.catalogItem.scheduledAt)}</small> : null}
              </li>
            ))}
          </ul>
          {items.length > STAGE_PREVIEW ? (
            <StateButton
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className="mt-2 min-h-9 w-full rounded-xl border border-[var(--line)] text-xs font-light text-[var(--muted)] transition hover:border-[var(--main-line)] hover:text-[var(--ink)]"
            >
              {open ? tp("showLess") : tp("showMore", { count: items.length - STAGE_PREVIEW })}
            </StateButton>
          ) : null}
        </>
      ) : null}
    </article>
  );
}


/** The group's shared answers for one item, read-only, with who last changed each — shown on the Grupo tab. */
function SharedAnswersSummary({ types, entries, itemId }: { types: EntryTypeView[]; entries: Entry[]; itemId: Id }) {
  const tSa = useTranslations("sharedAnswers");
  const tc = useTranslations("common");
  const f = useGoaFormat();
  const words = { yes: tc("yes"), no: tc("no") };
  return (
    <div className="mb-5 space-y-3 border-b border-[var(--line)] pb-5">
      {types.map((type) => {
        const shared = entries.find((entry) => entry.entryTypeId === type.id && itemIdForEntry(entry) === itemId && entry.answerScope === "shared");
        const values = shared ? valuesAsRecord(shared.values) : {};
        const shown = type.fields.filter((field) => field.id && displayAnswer(field, values[field.id], words));
        return (
          <div key={type.id} className="rounded-xl border border-[var(--main-line)] bg-[var(--main-soft)]/25 px-4 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--main-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--main-strong)]"><SharedGlyph />{tSa("badge")}</span>
              <strong className="text-sm font-medium">{type.name}</strong>
            </div>
            {shared ? (
              <dl className="mt-2 space-y-1">
                {shown.map((field) => (
                  <div key={field.id} className="flex flex-wrap items-baseline gap-x-2">
                    <dt className="text-xs text-[var(--muted)]">{field.label}</dt>
                    <dd className="text-base font-light">{displayAnswer(field, values[field.id as Id], words)}</dd>
                  </div>
                ))}
              </dl>
            ) : <p className="mt-2 text-sm text-[var(--muted)]">{tSa("notFilled")}</p>}
            {shared?.lastEditedByName ? <p className="mt-2 text-[11px] text-[var(--muted)]">{tSa("lastEdited", { name: shared.lastEditedByName, when: f.dateTime(shared.updatedAt) })}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

/** Full item context belongs beside the response form, while the picker stays compact. */
function SelectedItemProperties({ item, library }: { item: ChallengeItem; library: ChallengeLibraryRef | null }) {
  const tc = useTranslations("common");
  const f = useGoaFormat();
  const { properties } = useLibraryProperties(library);
  const catalog = item.catalogItem;
  if (!catalog) return null;

  const native = (key: string, value: string | number | null | undefined) => {
    const property = properties?.find((entry) => entry.storage === "native" && entry.key === key);
    return property?.hidden || value === null || value === undefined || value === "" ? [] : [String(value)];
  };
  const details = [
    ...native("author", catalog.author),
    ...native("year", catalog.year),
    ...native("main_genre", catalog.mainGenre),
    ...native("page_count", catalog.pageCount),
    ...native("runtime_minutes", formatRuntime(catalog.runtimeMinutes)),
    ...native("scheduled_at", catalog.scheduledAt ? f.eventWhen(catalog.scheduledAt) : null),
    ...(catalog.attributes ?? []).flatMap((attribute) => {
      const property = properties?.find((entry) => entry.storage === "attribute" && (entry.attributeKey ?? entry.key) === attribute.key);
      if (property?.hidden || attribute.value === "") return [];
      return [attribute.type === "boolean" ? attribute.value ? tc("yes") : tc("no") : attribute.type === "date" ? f.date(String(attribute.value)) : attribute.type === "minutes" ? formatRuntime(Number(attribute.value)) ?? String(attribute.value) : withUnit(String(attribute.value), attribute.unit)];
    }),
  ];
  if (!details.length) return null;
  return <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[var(--muted)] [overflow-wrap:anywhere]">
    {details.join(" · ")}
  </p>;
}

export function ParticipantChallengeScreen({
  challenge,
  entries,
  user,
  tab,
  onTab,
  onBack,
  backLabel,
  onAdmin,
  onSaveEntry,
  onSaveSession,
  onAddSessionItem,
  onDeleteEntry,
  onReload,
  onRevealItem,
  onCreateChallengeInvite,
  preview = false,
  previewActions,
  previewEndActions,
  itemTools,
}: {
  challenge: ChallengeDetail;
  entries: Entry[];
  user: User | null;
  tab: ParticipantTab;
  onTab: (tab: ParticipantTab) => void;
  onBack: () => void;
  /** What the button says — the parent screen's name; falls back to plain "Back". */
  backLabel?: string;
  onAdmin?: () => void;
  onSaveEntry?: (itemId: Id | null, values: Record<Id, unknown>, entry?: Entry, occurredOn?: string | null, entryTypeId?: Id, checkpointId?: Id | null, options?: { expectedUpdatedAt?: string | null }) => Promise<void>;
  /** A check-in that holds a record per item (a workout): saves it whole — a new one, or the given one rewritten. */
  onSaveSession?: (payload: SessionPayload, entry?: Entry) => Promise<SessionSaveResult>;
  /** For someone who may add items (an admin, or the owner of a personal challenge): adds one and returns its id. */
  onAddSessionItem?: (title: string) => Promise<Id>;
  /** Managers only: renames a record type ("Treino" → "Sessão") straight from Today. */
  onDeleteEntry?: (entryId: Id) => Promise<void>;
  /** Re-reads the challenge and its entries — used to show the latest shared answer after a clash. */
  onReload?: () => Promise<void>;
  /** Opens an item's sealed ratings for the whole group ("reveal together"). */
  onRevealItem?: (itemId: Id) => Promise<void>;
  /** Managers: makes a link that brings someone into the group and straight into this challenge. */
  onCreateChallengeInvite?: () => Promise<string>;
  /** Read-only public view (a published template): drops the Today tab and every
   *  entry form, keeps the header + rules + schedule + the Results showcase. */
  preview?: boolean;
  /** A template preview's actions before the Results button. */
  previewActions?: ReactNode;
  /** Actions aligned to the far side of a template preview's card. */
  previewEndActions?: ReactNode;
  /**
   * For whoever manages the challenge: add items and edit an item's details right from Today — the same
   * dialogs as Manage › Items.
   */
  itemTools?: {
    members: Member[];
    scope: CatalogScope;
    onAdd: (items: ChallengeItemInput[]) => Promise<void>;
    onUpdate: (itemId: Id, payload: Record<string, unknown>) => Promise<void>;
    onRemove: (itemId: Id) => Promise<void>;
  };
}) {
  const t = useTranslations("participant");
  const tNav = useTranslations("nav");
  const trules = useTranslations("rules");
  const tStages = useTranslations("checkpointPlanner");
  // The challenge's main kind of entry (a habit's check-in, a film's rating): it names the plain form's Save button.
  const primaryPurpose = (challenge.entryTypes.find((type) => type.isPrimary) ?? challenge.entryTypes[0])?.purpose;
  const f = useGoaFormat();
  const longDate: Intl.DateTimeFormatOptions = { day: "2-digit", month: "long", year: "numeric" };
  const timeZone = challenge.timeZone ?? "America/Sao_Paulo";
  // Adding and editing items from Today: only on a running list with its library, for whoever manages it.
  const canAddItems = Boolean(itemTools) && !preview && challenge.submissionMode === "item" && challenge.status !== "closed" && Boolean(challenge.libraries?.length);
  const [addingItems, setAddingItems] = useState(false);
  // The PDF log, over the challenge.
  const [exporting, setExporting] = useState(false);
  const closeExport = useCallback(() => setExporting(false), []);
  const [editingItem, setEditingItem] = useState<ChallengeItem | null>(null);
  // A shared answer has no author (`userId` is null), so it rides along with every person's own.
  const ownEntries = entries.filter((entry) => !entry.userId || entry.userId === user?.id);
  const sharedTypes = challenge.entryTypes.filter((type) => type.answerScope === "shared");
  const hasShared = sharedTypes.length > 0;
  // Progress counts only the "done" signal — an expectation or a mid-round
  // progress note isn't a completion.
  const doneEntries = challenge.completionEntryTypeId
    ? ownEntries.filter((entry) => entry.entryTypeId === challenge.completionEntryTypeId)
    : ownEntries;
  const entriesByItem = useMemo(() => {
    const map = new Map<Id | null, Entry>();
    for (const entry of ownEntries) {
      if (entry.answerScope !== "shared") map.set(itemIdForEntry(entry), entry);
    }
    return map;
  }, [ownEntries]);
  // The "done" tick tracks completion only — any other entry (an expectation, a
  // half-read progress note) leaves the item still pending. With shared answers
  // in play it also waits for the group's required ones (see `isItemDone`).
  const doneItems = useDoneItems(challenge, entries, user?.id);
  const doneByItem: Set<Id | null> = hasShared
    ? doneItems.forViewer
    : new Set(doneEntries.map((entry) => itemIdForEntry(entry)));
  // The rating this participant gave each item (from whichever entry carries the
  // rating field) — shown at the end of every checkpoint row. Only entry types
  // whose *purpose* is "rating" count here — an expectation's field uses the
  // same rating widget but is a different question, and mixing the two in with
  // the real rating both overwrote it (self) and duplicated the person (group).
  const readRating = useMemo(() => entryRatingReader(challenge), [challenge]);
  const ratingByItem = useMemo(() => {
    const map = new Map<Id, number>();
    for (const entry of ownEntries) {
      const itemId = itemIdForEntry(entry);
      const value = itemId ? readRating(entry) : null;
      if (itemId && value !== null) map.set(itemId, value);
    }
    return map;
  }, [ownEntries, readRating]);
  // Everyone else's rating for each item — shown alongside the entry form so a
  // person can weigh their own take against the group's while filling it in,
  // not just after the round closes.
  const groupRatingsByItem = useMemo(() => {
    const map = new Map<Id, Array<{ id: Id; name: string; value: number }>>();
    for (const entry of entries) {
      if (entry.userId && entry.userId === user?.id) continue;
      const itemId = itemIdForEntry(entry);
      const value = itemId ? readRating(entry) : null;
      if (!itemId || value === null) continue;
      const list = map.get(itemId) ?? [];
      list.push({ id: entry.userId ?? entry.id, name: entry.participantName ?? "—", value });
      map.set(itemId, list);
    }
    return map;
  }, [entries, user?.id, readRating]);
  const sortedItems = useMemo(() => [...challenge.items].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)), [challenge.items]);
  // Stages fold into the list on Today: each stage's name (and period) heads its items, so no item is listed twice.
  // Items no stage holds come last under "No stage". A hidden schedule (showSchedule off) keeps the plain list.
  const stageGroups = useMemo<PickerGroup[] | undefined>(() => {
    if (challenge.showSchedule === false) return undefined;
    const stages = [...challenge.checkpoints].filter((cp) => cp.kind && cp.kind !== "day").sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    if (!stages.length) return undefined;
    const stageIds = new Set(stages.map((stage) => stage.id));
    const groups: PickerGroup[] = stages.map((stage) => ({
      id: stage.id,
      title: stage.title,
      period: stage.opensAt || stage.dueAt ? f.dateRange(stage.opensAt, stage.dueAt) : null,
      ids: sortedItems.filter((item) => item.checkpointId === stage.id).map((item) => item.id),
    }));
    const loose = sortedItems.filter((item) => !item.checkpointId || !stageIds.has(item.checkpointId));
    if (loose.length) groups.push({ id: "no-stage", title: tStages("unassigned"), period: null, ids: loose.map((item) => item.id) });
    return groups;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [challenge.checkpoints, challenge.showSchedule, sortedItems]);
  // The list on Today: in the order items were added (by stage when there are stages), numbered from 01 down.
  const pickerItems = useMemo(() => {
    if (!stageGroups) return sortedItems;
    const byId = new Map(sortedItems.map((item) => [item.id, item]));
    return stageGroups.flatMap((group) => group.ids.map((id) => byId.get(id)!));
  }, [stageGroups, sortedItems]);
  // A workout-style challenge: one check-in that holds a record for each of several items. It replaces the
  // per-item picker and form on Today, and its progress is "check-ins logged", not "items done".
  const sessionSpec = useMemo(() => sessionSpecOf(challenge), [challenge]);
  const tSession = useTranslations("sessionLog");
  const checkinCountFor = (participantUserId: Id | undefined) => sessionSpec
    ? entries.filter((entry) => entry.entryTypeId === sessionSpec.visit.id && entry.userId === participantUserId).length
    : 0;
  const sortedSessions = useMemo(
    () => [...(challenge.checkpoints ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    [challenge.checkpoints],
  );
  // "Filme X na sessão Y" — a round whose entries carry both a round item and a
  // dated session. The session picker drives the item; a plain items-only or
  // sessions-only round never enters this branch.
  const sessionMode =
    sortedSessions.length > 0
    && sortedItems.length > 0
    && challenge.entryTypes.some((type) => type.targetPolicy !== "none" && type.schedulePolicy === "checkpoint");
  // A daily check-in that is NOT tied to a checkpoint (an undated habit, or a
  // dated habit whose type is `while_active`) always shows the plain "check in
  // today" form — it never needs an item or a checkpoint selected. Only a
  // checkpoint-scheduled daily type (dated Library / reading_daily) uses the
  // session picker.
  const directDaily = challenge.submissionMode === "daily"
    && !challenge.entryTypes.some((type) => type.submissionMode === "daily" && type.schedulePolicy === "checkpoint");
  const undatedDaily = directDaily;
  const today = dateKeyInSaoPaulo(new Date());
  // "" means the participant hasn't picked a date. The plain round form saves it
  // as-is (no date); the daily / per-day forms fall back to `today`.
  const [occurredOn, setOccurredOn] = useState("");
  // Past the challenge's end (or reopened without new dates) the day to log for is its last one, never a day outside
  // the period: the server refuses those too.
  const lastLoggableDay = challenge.endsOn && challenge.endsOn < today ? challenge.endsOn : today;
  const effectiveOccurredOn = occurredOn || lastLoggableDay;
  const defaultItem = sortedItems.find((item) => item.status === "open" && !entriesByItem.has(item.id))
    ?? sortedItems.find((item) => !entriesByItem.has(item.id) && item.status !== "scheduled" && item.status !== "closed")
    ?? [...sortedItems].reverse().find((item) => entriesByItem.has(item.id))
    ?? sortedItems[0]
    ?? null;
  const [selectedItemId, setSelectedItemId] = useState<Id | null>(defaultItem?.id ?? null);
  const [selectedSessionId, setSelectedSessionId] = useState<Id | null>(null);
  const selectedSession = sessionMode
    ? sortedSessions.find((session) => session.id === selectedSessionId)
      ?? sortedSessions.find((session) => session.status === "open")
      ?? sortedSessions[0]
      ?? null
    : null;
  const selectedItem = sessionMode
    ? sortedItems.find((item) => item.checkpointId === selectedSession?.id) ?? null
    : sortedItems.find((item) => item.id === selectedItemId) ?? defaultItem;
  const currentEntry = undatedDaily
    ? ownEntries.find((entry) => entry.occurredOn === effectiveOccurredOn)
    : selectedItem
      ? entriesByItem.get(selectedItem.id)
      : ownEntries.find((entry) => !itemIdForEntry(entry));
  const doneCount = hasShared ? doneByItem.size : Math.min(doneEntries.length, sortedItems.length);
  const completion = sortedItems.length ? Math.min(100, Math.round((doneCount / sortedItems.length) * 100)) : 0;
  const scheduled = isChallengeScheduled(challenge.status, challenge.startsOn, challenge.submissionMode);
  const livingList = isLivingList(challenge);
  const ruleSections = useMemo(
    () => visibleRuleSections(challenge.ruleSections, challenge.rules, trules("legacyTitle")),
    [challenge.ruleSections, challenge.rules, trules],
  );
  const unavailableMessage = f.entryUnavailableMessage({
    challengeStatus: challenge.status,
    isParticipant: challenge.isParticipant,
    itemStatus: selectedItem?.status,
    opensAt: selectedItem?.opensAt,
    schedulePrecision: selectedItem?.schedulePrecision,
    timeZone,
  });
  const sessionUnavailable = f.entryUnavailableMessage({ challengeStatus: challenge.status, isParticipant: challenge.isParticipant });
  const itemForms = itemEntryTypes(challenge);
  const useItemPanel = itemForms.length > 0 && !undatedDaily && Boolean(selectedItem);
  const perDayItem = itemForms.some((type) => type.cardinality === "once_per_item_day");
  // Whether this challenge has any rating-purpose form at all.
  const hasRatingType = itemForms.some((type) => type.purpose === "rating" && type.answerScope !== "shared");
  // A daily / per-day round needs a concrete date, so it gets a prominent picker.
  // A plain round instead offers the date among the entry form's optional fields.
  const dateRequired = undatedDaily || (useItemPanel && perDayItem);
  const canDeleteEntry = challenge.status === "active" ? onDeleteEntry : undefined;
  const hasGroup = challenge.participants.length > 1;
  // The thread: drawn on the Results tab, downloadable as pages from the header.
  const { input: storyInput, story } = useChallengeStory(challenge, entries);
  // A template preview has no entries of its own to read — the server sends its public thread instead.
  const previewStory = usePreviewStory(challenge);
  // "Reveal together": ratings stay sealed until someone reveals the item.
  const sealedType = sealedRatingType(challenge);

  // The check-in log replaces the date picker wherever a day is what you pick:
  // a book's daily progress, or a habit's daily check-in. Session-bound rounds
  // keep their session picker.
  const logDayType = useItemPanel && perDayItem && !sessionMode
    ? itemForms.find((type) => type.cardinality === "once_per_item_day" && type.answerScope !== "shared") ?? null
    : null;
  const logItem = logDayType ? selectedItem : null;
  const showLog = !preview && (Boolean(logDayType && logItem) || undatedDaily);
  const logFields = logDayType ? logDayType.fields : challenge.fields;
  const logCounterField = showLog ? counterField(logFields) : null;
  const logRecords = new Map<string, LogRecord>();
  if (showLog) {
    for (const entry of ownEntries) {
      if (!entry.occurredOn || entry.answerScope === "shared") continue;
      if (logDayType ? (itemIdForEntry(entry) !== logItem?.id || entry.entryTypeId !== logDayType.id) : itemIdForEntry(entry)) continue;
      const raw = logCounterField?.id ? valuesAsRecord(entry.values)[logCounterField.id] : null;
      const value = raw === null || raw === undefined || raw === "" || !Number.isFinite(Number(raw)) ? null : Number(raw);
      logRecords.set(entry.occurredOn, { entry, value: logCounterField ? value ?? 0 : null });
    }
  }
  const logOpensOn = logItem?.opensAt ? instantToDateKey(logItem.opensAt, timeZone) : null;
  const logDueOn = logItem?.dueAt ? instantToDateKey(logItem.dueAt, timeZone) : null;
  const logBounds = logRange({ today, startsOn: challenge.startsOn, endsOn: challenge.endsOn, opensOn: logOpensOn, dueOn: logDueOn, loggedDays: [...logRecords.keys()] });
  const logDeadline = logDueOn ?? challenge.endsOn ?? null;
  const completionType = logDayType ? itemForms.find((type) => type.purpose === "completion" && type.answerScope !== "shared") ?? null : null;
  const finishedBook = Boolean(completionType && logItem && ownEntries.some((entry) => entry.entryTypeId === completionType.id && itemIdForEntry(entry) === logItem.id));
  const logCounter: LogCounter | null = logCounterField ? {
    field: logCounterField,
    notes: logFields.filter((field) => field.id && field !== logCounterField),
    ...countGoal(logCounterField, logItem?.catalogItem),
    // Already finished another way (rated on a shelf, "Terminei" in a club): the road shows full.
    done: Boolean(logItem && doneByItem.has(logItem.id)),
    unit: logCounterField.config?.unit ?? null,
    entry: logCounterField.config?.count?.entry,
    paceFrom: logOpensOn ?? challenge.startsOn ?? logBounds.from,
    paceTo: logDueOn ?? challenge.endsOn ?? null,
    onSave: (day, values, entry) => onSaveEntry!(logItem?.id ?? null, values, entry, entry ? undefined : day, logDayType?.id || undefined),
    onDelete: canDeleteEntry ? (entry) => canDeleteEntry(entry.id) : undefined,
    // Reaching the last page points at "Terminei" — it never records the finish by itself.
    onFinish: completionType && !finishedBook ? () => {
      const section = document.getElementById(`entry-type-${completionType.id}`);
      section?.scrollIntoView({ behavior: "smooth", block: "center" });
      section?.querySelector<HTMLElement>("button, input, textarea")?.focus({ preventScroll: true });
    } : undefined,
  } : null;

  // A count whose dates are out of sight: just the road and today's editor (the day is still saved quietly).
  const countHidesDates = logCounterField?.config?.count?.showDates === false;
  // How far each book is, for the list of books: the pages counted so far against its page count.
  const pagesByItem = new Map<Id, number>();
  const bookCount = logDayType && logCounterField?.id && countGoal(logCounterField, { pageCount: 1, kind: "book" }).perItem ? logCounterField : null;
  if (bookCount) {
    for (const entry of ownEntries) {
      const itemId = itemIdForEntry(entry);
      if (entry.entryTypeId !== logDayType?.id || !itemId) continue;
      const amount = Number(valuesAsRecord(entry.values)[bookCount.id as Id]);
      if (Number.isFinite(amount)) pagesByItem.set(itemId, (pagesByItem.get(itemId) ?? 0) + amount);
    }
  }

  // The Grupo tab shows everyone's status for whichever item/session is
  // currently selected in the shared "Checkpoints" picker, plus two
  // mode-independent stats: overall completion and freshness of their last entry.
  const doneForParticipant = (participantUserId: Id | undefined, itemId: Id) =>
    hasShared
      ? doneItems.isDone(participantUserId, itemId)
      : entries.some((entry) =>
          entry.userId === participantUserId
          && itemIdForEntry(entry) === itemId
          && (!challenge.completionEntryTypeId || entry.entryTypeId === challenge.completionEntryTypeId));
  const ratingForParticipant = (participantUserId: Id | undefined, itemId: Id): number | null => {
    if (participantUserId && participantUserId === user?.id) return ratingByItem.get(itemId) ?? null;
    return groupRatingsByItem.get(itemId)?.find((rating) => rating.id === participantUserId)?.value ?? null;
  };
  const completedCountForParticipant = (participantUserId: Id | undefined): number =>
    sortedItems.filter((item) => doneForParticipant(participantUserId, item.id)).length;
  // An entry with no explicit date (a retrospective/undated form) still has a
  // submission timestamp — fall back to that so "last register" always has an answer.
  const dayKeyForEntry = (entry: Entry): string | null =>
    entry.occurredOn ?? (entry.submittedAt ? dateKeyInSaoPaulo(new Date(entry.submittedAt)) : null);
  const lastEntryDaysAgo = (participantUserId: Id | undefined): number | null => {
    let latest: string | null = null;
    for (const entry of entries) {
      if (entry.userId !== participantUserId) continue;
      const day = dayKeyForEntry(entry);
      if (day && (!latest || day > latest)) latest = day;
    }
    if (!latest) return null;
    return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${latest}T00:00:00Z`)) / 86_400_000);
  };

  // A template preview has nothing to log — only the Results showcase.
  const activeTab: ParticipantTab = preview ? "results" : tab;
  // A closed challenge still opens Today, read only, its greens turned to greys.
  const closedToday = activeTab === "today" && challenge.status === "closed";
  const tabs: Array<{ id: ParticipantTab }> = preview
    ? [{ id: "results" }]
    : hasGroup
      ? [{ id: "today" }, { id: "grupo" }, { id: "results" }]
      : [{ id: "today" }, { id: "results" }];

  // The picker on Today drives which checkpoint the form is filling; each row
  // ends with the rating this participant gave it.
  const checkpointPicker = sessionSpec ? null : sessionMode && sortedSessions.length > 1 ? (
    <EntryPicker
      title={t("sessionsTitle")}
      selectedId={selectedSession?.id ?? null}
      onSelect={(id) => setSelectedSessionId(id)}
      options={sortedSessions.map((session) => {
        const boundItem = sortedItems.find((item) => item.checkpointId === session.id);
        const soon = session.status === "scheduled";
        const label = boundItem?.title ?? session.title;
        return {
          id: session.id,
          label, soon, statusLabel: soon ? t("checkpointSoonLabel") : undefined, rating: boundItem ? ratingByItem.get(boundItem.id) ?? null : null };
      })}
    />
  ) : sortedItems.length > 1 || canAddItems ? (
    <EntryPicker
      onAdd={canAddItems ? () => setAddingItems(true) : undefined}
      onEdit={itemTools && !preview ? (id) => setEditingItem(sortedItems.find((item) => item.id === id) ?? null) : undefined}
      title={t("checkpointsTitle")}
      groups={stageGroups}
      tally={t("checkpointTally", { done: doneCount, pending: Math.max(0, sortedItems.length - doneCount) })}
      selectedId={selectedItem?.id ?? null}
      onSelect={(id) => setSelectedItemId(id)}
      options={pickerItems.map((item) => {
        const done = doneByItem.has(item.id);
        const soon = item.status === "scheduled" && !entriesByItem.has(item.id);
        const label = item.title;
        // An item counted toward its own goal says how far you are ("p. 212 de 340 · faltam 128" for a book,
        // "12 de 21 · faltam 9" for anything else), or that it's done.
        const read = pagesByItem.get(item.id);
        const pages = bookCount ? countGoal(bookCount, item.catalogItem).total : null;
        const progress = !pages || !bookCount ? null
          : done || (read ?? 0) >= pages ? t("bookDone")
            : read === undefined ? null : t(item.catalogItem?.kind === "book" ? "bookProgress" : "countProgress", { page: read, total: pages, left: pages - read });
        return { id: item.id, label, done, soon, statusLabel: done ? "" : soon ? t("checkpointSoonLabel") : undefined, meta: progress ?? undefined, rating: ratingByItem.get(item.id) ?? null };
      })}
    />
  ) : null;


  return (
    <main className="mx-auto max-w-7xl overflow-x-clip px-4 py-6 pb-28 sm:px-6 sm:py-10">
      {/* Only a phone without the dock needs this row (a template preview); the dock's ‹ or a computer's header does the rest. */}
      <div className={cx("mb-5 flex items-center sm:hidden", tabs.length > 1 && "hidden")}>
        <BackButton onClick={onBack} label={backLabel ?? t("back")} />
      </div>
      <section className="relative isolate min-w-0 overflow-hidden rounded-[28px] text-[var(--spotlight-ink)]" style={ruleSections.length ? { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 } : undefined}>
        <div className="relative overflow-hidden bg-[var(--spotlight)] p-6 sm:p-9">
          <div className="relative z-10">
            <div className="flex items-center justify-between gap-3">
              {livingList ? <span /> : <ChallengeStatusBadge status={challenge.status} startsOn={challenge.startsOn} submissionMode={challenge.submissionMode} />}
              {livingList ? null : <span className="text-xs text-white/65">{f.dateRange(challenge.startsOn, challenge.endsOn)}</span>}
            </div>
            <h1 className="mt-10 max-w-3xl text-4xl font-medium leading-none tracking-[-0.055em] sm:text-6xl">{challenge.title}</h1>
            {challenge.description ? <p className="mt-4 max-w-2xl text-sm leading-6 text-white/70">{challenge.description}</p> : null}
            {!preview && !sessionSpec && sortedItems.length ? <div className="mt-8 max-w-2xl"><div className="mb-2 flex justify-between text-xs text-white/70"><span>{t.rich("entriesProgress", { done: doneCount, total: sortedItems.length, b: (chunks) => <strong className="text-white">{chunks}</strong> })}</span><span>{completion}%</span></div><div className="h-2 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full bg-[var(--status-active)]" style={{ width: `${Math.min(100, completion)}%` }} /></div></div> : null}
            {!preview
              ? (
                <ChallengeCardActions
                  onExport={() => setExporting(true)}
                  extra={<DownloadPagesButton input={storyInput} story={story} metrics={challenge.metrics ?? []} />}
                  // Manage: the app's settings sliders, on the right of the same row, dressed like "Download pages".
                  end={onAdmin ? (
                    <StateButton type="button" onClick={onAdmin} aria-label={t("manage")} title={t("manage")} className="ml-auto inline-flex h-10 w-10 cursor-pointer items-center justify-center gap-2 rounded-full border border-white/35 text-sm text-[var(--spotlight-ink)] transition hover:border-white/60 hover:bg-white/5 sm:w-auto sm:px-4">
                      <SlidersIcon className="h-[18px] w-[18px] flex-none sm:h-4 sm:w-4" />
                      <span className="hidden sm:inline">{t("manage")}</span>
                    </StateButton>
                  ) : undefined}
                />
              )
              : (
                <div className="mt-8 flex flex-wrap gap-2">
                  {previewActions}
                  {previewStory ? <DownloadPagesButton compactOnMobile input={previewStory.input} story={previewStory.story} metrics={challenge.metrics ?? []} /> : null}
                  {previewEndActions}
                </div>
              )}
          </div>
          <span className="pointer-events-none absolute -right-28 -top-36 h-96 w-96 rounded-full border border-white/10" aria-hidden="true" />
        </div>
        <ChallengeCoverRules rules={ruleSections} />
      </section>

      {scheduled ? <section className="mt-5 rounded-2xl border border-[var(--main-line)] bg-[var(--paper)] px-5 py-4"><strong className="text-[var(--main-strong)]">{t("scheduledTitle", { date: f.date(challenge.startsOn, longDate) })}</strong><p className="mt-1 text-sm leading-6 text-[var(--muted)]">{t("scheduledBody")}</p></section> : null}
      {/* The Cronograma grid only matters where a checkpoint drives what's on
          screen — Today (picking one to log), or a template preview (which
          collapses everything to "results" but still wants the schedule as
          read-only context). Grupo already lists the same checkpoints as
          table columns, and a real Results tab doesn't act on one at all. */}
      {/* The stages live in the item list when it's shown; only without it do they get their own section. */}
      {(activeTab === "today" || preview) && !sessionSpec && !(stageGroups && checkpointPicker && !sessionMode) ? <CheckpointSchedule challenge={challenge} /> : null}

      {/* Shared across Today and Grupo — whichever item/session is picked here
          is what both tabs act on, so it lives above the tab selector itself,
          not inside either tab's own body. */}
      {checkpointPicker && activeTab !== "results" ? <div className={cx("mt-5", closedToday && "goa-readonly")}>{checkpointPicker}</div> : null}

      {tabs.length > 1 ? (
        <nav className="mt-5 hidden gap-1 rounded-2xl bg-[var(--wash-strong)]/70 p-1 sm:flex" aria-label={t("navAria")}>
          {tabs.map((item) => <StateButton className={cx("min-h-11 flex-1 rounded-xl px-3 text-sm font-light", activeTab === item.id ? "bg-[var(--paper)] text-[var(--ink-strong)] shadow-[var(--elevate-1)]" : "text-[var(--muted)] transition hover:text-[var(--ink-strong)]")} type="button" onClick={() => onTab(item.id)} key={item.id}>{t(`tabs.${item.id}`)}</StateButton>)}
        </nav>
      ) : null}

      <div className={cx("mt-5", closedToday && "goa-readonly")}>
        {activeTab === "today" && challenge.status !== "draft" ? (
          sessionSpec ? (
            <SessionLog
              challenge={challenge}
              spec={sessionSpec}
              entries={entries}
              userId={user?.id}
              canEdit={Boolean(onSaveSession) && !sessionUnavailable}
              unavailableMessage={sessionUnavailable}
              onSave={(payload, entry) => onSaveSession!(payload, entry)}
              onDelete={canDeleteEntry}
              onAddItem={challenge.status === "active" ? onAddSessionItem : undefined}
            />
          ) : challenge.submissionMode !== "free" && !selectedItem && !undatedDaily ? (
            <FaceEmptyState title={t("noCheckpointTitle")} />
          ) : (
            <div>
              <section className={cx(cardClass, "min-w-0 p-5 sm:p-7")}>
                {/* A habit's log names the day itself, so its card needs no "Check-in for …" title on top. */}
                {showLog && !selectedItem ? null : <div className="mb-5 flex flex-col gap-3 border-b border-[var(--line)] pb-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <h2 className={cx("font-light tracking-[-0.04em]", selectedItem ? "text-xl sm:text-[22px]" : "text-2xl")}>
                      {selectedItem
                        ? selectedItem.title
                        : (undatedDaily ? t("checkInOf", { date: f.date(effectiveOccurredOn, longDate) }) : t("newEntry"))}
                    </h2>
                    {selectedItem ? <SelectedItemProperties item={selectedItem} library={(challenge.libraries ?? []).find((library) => library.kind === selectedItem.catalogItem?.kind) ?? null} /> : null}
                  </div>
                  {selectedItem?.dueAt
                    ? <span className={cx("flex-none rounded-full px-3 py-2 text-xs font-medium", selectedItem.status === "past_due" ? "bg-[var(--warn-soft)] text-[var(--warn)]" : "bg-[var(--wash)] text-[var(--muted)]")}>
                        {t("dueBy", { date: f.itemDeadline(selectedItem, timeZone) ?? "" })}
                      </span>
                    : null
                  }
                </div>}
                {showLog ? (
                  <CheckinLog
                    hideDayHeading
                    from={logBounds.from}
                    to={logBounds.to}
                    today={today}
                    deadline={logDeadline}
                    records={logRecords}
                    selectedDay={countHidesDates ? lastLoggableDay : effectiveOccurredOn}
                    onSelectDay={setOccurredOn}
                    counter={logCounter}
                    compact={countHidesDates}
                    canEdit={!unavailableMessage && Boolean(onSaveEntry)}
                    unavailableMessage={unavailableMessage}
                    openEnded={!challenge.startsOn && !challenge.endsOn && !logOpensOn && !logDueOn}
                  >
                    {logItem ? (
                      <ItemEntryPanel key={`${logItem.id}-no-session`} challenge={challenge} item={logItem} entries={entries} ownEntries={ownEntries} timeZone={timeZone} onReload={onReload} occurredOn={occurredOn} today={today} unavailableMessage={unavailableMessage} canEdit={!unavailableMessage} onSaveEntry={onSaveEntry!} onDeleteEntry={canDeleteEntry} />
                    ) : (
                      <DynamicEntryForm key={`daily-${effectiveOccurredOn}-${currentEntry?.id ?? "new"}`} purpose={primaryPurpose} timeZone={timeZone} heading={effectiveOccurredOn === today ? t("yourResponseToday") : effectiveOccurredOn === shiftDateKey(today,{days:-1}) ? t("yourResponseYesterday") : t("yourResponseOnDate", {date:f.date(effectiveOccurredOn,{day:"numeric",month:"long"})})} fields={challenge.fields} item={null} entry={currentEntry} canEdit={!unavailableMessage} unavailableMessage={unavailableMessage} onSave={(values, entry) => onSaveEntry!(null, values, entry, effectiveOccurredOn)} onDelete={currentEntry && canDeleteEntry ? () => canDeleteEntry(currentEntry.id) : undefined} />
                    )}
                  </CheckinLog>
                ) : null}
                {/* The rest of the book's forms (Terminei, a rating) follow the log's own editor. */}
                {showLog && logItem && logCounter && itemForms.some((type) => type.id !== logDayType?.id) ? (
                  <div className="mt-8 border-t border-[var(--line)] pt-6">
                    <ItemEntryPanel key={`${logItem.id}-rest`} challenge={challenge} item={logItem} entries={entries} ownEntries={ownEntries} timeZone={timeZone} onReload={onReload} occurredOn={occurredOn} today={today} unavailableMessage={unavailableMessage} canEdit={!unavailableMessage} onSaveEntry={onSaveEntry!} onDeleteEntry={canDeleteEntry} skipTypeId={logDayType?.id} />
                  </div>
                ) : null}
                {showLog ? null : <>
                {/* When more than one form is stacked (ItemEntryPanel), "Sua
                    resposta" introduces the whole group and each form gets
                    its own heading below. A single form instead takes the
                    label itself, in the same row as its own lock icon —
                    otherwise the icon sits in its own row with nothing next
                    to it, an orphaned control with a visible gap above it. */}

                {dateRequired ? <label className="mb-5 block"><span className={labelClass}>{t("occurredOnLabel")}</span><input className={inputClass} type="date" max={today} value={effectiveOccurredOn} disabled={Boolean(unavailableMessage)} onChange={(event) => setOccurredOn(event.target.value || today)} /><small className="mt-1 block text-[var(--muted)]">{t("occurredOnHint")}</small></label> : !useItemPanel && currentEntry?.occurredOn ? <p className="mb-5 text-xs text-[var(--muted)]">{t("occurredOn", { date: f.date(currentEntry.occurredOn, longDate) })}</p> : null}
                {useItemPanel && selectedItem ? (
                  <ItemEntryPanel key={`${selectedItem.id}-${selectedSession?.id ?? "no-session"}`} challenge={challenge} item={selectedItem} entries={entries} ownEntries={ownEntries} timeZone={timeZone} onReload={onReload} occurredOn={occurredOn} today={today} unavailableMessage={unavailableMessage} canEdit={!unavailableMessage} checkpointId={selectedSession?.id ?? null} onSaveEntry={onSaveEntry!} onDeleteEntry={canDeleteEntry} />
                ) : (
                  <DynamicEntryForm key={`${selectedItem?.id ?? "free"}-${undatedDaily ? effectiveOccurredOn : "fixed"}-${currentEntry?.id ?? "new"}`} purpose={primaryPurpose} timeZone={timeZone} heading={t("yourResponseTitle")} fields={challenge.fields} item={selectedItem ?? null} entry={currentEntry} canEdit={!unavailableMessage} unavailableMessage={unavailableMessage} onSave={(values, entry) => onSaveEntry!(selectedItem?.id ?? null, values, entry, undatedDaily ? effectiveOccurredOn : undefined)} onDelete={currentEntry && canDeleteEntry ? () => canDeleteEntry(currentEntry.id) : undefined} />
                )}
                </>}
              </section>
              {sealedType && (logItem ?? selectedItem) ? (
                <div className="mt-5">
                  <RevealPanel challenge={challenge} item={(logItem ?? selectedItem)!} type={sealedType} entries={entries} userId={user?.id} onReveal={onRevealItem} onPoll={onReload} onCreateInvite={onCreateChallengeInvite} />
                </div>
              ) : null}
            </div>
          )
        ) : null}

        {activeTab === "grupo" && sessionSpec ? (
          <section className={cx(cardClass, "min-w-0 p-5 sm:p-7")}>
            <div className="divide-y divide-[var(--line)]">
              {[...challenge.participants].sort((a, b) => Number(b.userId === user?.id) - Number(a.userId === user?.id)).map((participant) => {
                const daysAgo = lastEntryDaysAgo(participant.userId);
                const caption = [
                  tSession("groupCount", { count: checkinCountFor(participant.userId) }),
                  daysAgo === null ? t("groupLastRegisterNone") : t("groupLastRegister", { days: daysAgo }),
                ].join(" · ");
                return (
                  <div key={participant.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                    <span className="grid h-9 w-9 flex-none place-items-center overflow-hidden rounded-full border-2 border-[var(--paper)] bg-[var(--main-line)]" aria-hidden="true"><AvatarMark /></span>
                    <div className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate text-sm">{participant.name} {participant.userId === user?.id && `(${t("youLabel")})`}</span>
                      <span className="block truncate text-xs text-[var(--muted)]">{caption}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {activeTab === "grupo" && !sessionSpec ? (
          <div>
            <section className={cx(cardClass, "min-w-0 p-5 sm:p-7")}>
              {selectedItem
                ? <h2 className="text-2xl font-light tracking-[-0.04em] mb-5 pb-5 border-b border-[var(--line)]">
                    {selectedItem.title}
                  </h2>
                : null
              }

              {selectedItem && sharedTypes.length ? <SharedAnswersSummary types={sharedTypes} entries={entries} itemId={selectedItem.id} /> : null}
              <div className="divide-y divide-[var(--line)]">
                {[...challenge.participants].sort((a, b) => Number(b.userId === user?.id) - Number(a.userId === user?.id)).map((participant) => {
                  const isSelf = participant.userId === user?.id;
                  const rating = selectedItem && hasRatingType ? ratingForParticipant(participant.userId, selectedItem.id) : null;
                  const daysAgo = lastEntryDaysAgo(participant.userId);
                  const completed = sortedItems.length > 1 ? completedCountForParticipant(participant.userId) : null;
                  const caption = [
                    completed !== null ? t("groupCompletion", { done: completed, total: sortedItems.length }) : null,
                    daysAgo === null ? t("groupLastRegisterNone") : t("groupLastRegister", { days: daysAgo }),
                  ].filter(Boolean).join(" · ");
                  return (
                    <div key={participant.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                      <span className="grid h-9 w-9 flex-none place-items-center overflow-hidden rounded-full border-2 border-[var(--paper)] bg-[var(--main-line)]" aria-hidden="true"><AvatarMark /></span>
                      <div className="min-w-0 flex-1 leading-tight">
                        <span className="block truncate text-sm">{participant.name} {isSelf && `(${t("youLabel")})`}</span>
                        <span className="block truncate text-xs text-[var(--muted)]">{caption}</span>
                      </div>
                      <div className="flex-none">
                        {rating !== null && !(sealedType && selectedItem && !isSelf && isSealed(challenge, selectedItem)) ? (
                          <RatingBar value={rating} />
                        ) : sealedType && selectedItem && isSealed(challenge, selectedItem) && participant.userId && selectedItem.answeredUserIds?.includes(participant.userId) ? (
                          <span className="text-xs text-[var(--muted)]">{t("groupSealed")}</span>
                        ) : (
                          <span className="text-sm text-[var(--muted)]"></span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        ) : null}

        {activeTab === "results" ? (
          preview
            ? previewStory ? <StoryView input={previewStory.input} story={previewStory.story} metrics={challenge.metrics ?? []} /> : <ResultView challenge={challenge} hideCompletionRate live={false} />
            : <ChallengeResults challenge={challenge} input={storyInput} story={story} fallback={<ResultView challenge={challenge} hideCompletionRate live />} />
        ) : null}
      </div>

      {tabs.length > 1 ? (
        <ChallengeDock
          tabs={tabs.map((item) => item.id)}
          active={activeTab}
          onTab={onTab}
          onBack={onBack}
          backLabel={backLabel ? tNav("dockBack", { label: backLabel }) : t("back")}
          label={t("navMobileAria")}
          tabLabel={(tab) => t(`tabs.${tab}`)}
        />
      ) : null}
      {exporting ? <ExportModal challenge={challenge} entries={entries} userId={user?.id ?? ""} onClose={closeExport} /> : null}
      {addingItems && itemTools ? (
        <AddItemsDialog
          members={itemTools.members}
          held={challenge.items.map((item) => ({ title: item.title, catalogItemId: item.catalogItem?.id }))}
          scope={itemTools.scope}
          libraries={challenge.libraries ?? []}

          timeZone={timeZone}
          onClose={() => setAddingItems(false)}
          onAdd={async (items) => { await itemTools.onAdd(items); setAddingItems(false); }}
        />
      ) : null}
      {editingItem && itemTools ? (
        <ItemEditorDialog
          item={editingItem}
          challenge={challenge}
          members={itemTools.members}
          library={(challenge.libraries ?? []).find((library) => library.kind === editingItem.catalogItem?.kind) ?? null}
          scope={itemTools.scope}

          onCancel={() => setEditingItem(null)}
          onSave={async (payload) => { await itemTools.onUpdate(editingItem.id, payload); setEditingItem(null); }}
          entryCount={entries.filter((entry) => itemIdForEntry(entry) === editingItem.id).length}
          onRemove={challenge.status !== "closed" ? async () => { await itemTools.onRemove(editingItem.id); setEditingItem(null); } : undefined}
        />
      ) : null}
    </main>
  );
}
