"use client";

import { StateButton } from "./state-button";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { AddItemsDialog } from "./cine-items";
import { ConfirmDialog, Dialog, FormDialog } from "./dialog";
import { useGoaFormat } from "./format";
import { ItemEditorDialog } from "./item-editor-dialog";
import type { CatalogScope } from "./libraries";
import { applyOrder, type DistributeMode, type OrderStrategy } from "./ordering";
import { canOrganise, OrganiseDialog, organiseFromItems } from "./organize-panel";
import { CheckinGroupsDialog, groupableProperties } from "./checkin-groups-dialog";
import { sessionSpecOf } from "./session-log";
import { parseProgressTracking, type CheckinPicker } from "../../lib/progress-tracking";
import { useLibrariesProperties, useNativePropertyName } from "./property-inputs";
import type { ChallengeDetail, ChallengeItem, ChallengeItemInput, CheckpointInput, Entry, Id, Member } from "./types";
import { itemIdForEntry, formatRuntime, withUnit } from "./utils";
import { AddRow, Button, ChevronIcon, SelectableCards, FaceEmptyState, Field, inputClass, ListMoreButton, rowIconClass, Select, SlidersIcon, StatusMessage } from "./ui";

/** The stage tools under the list (Organise, distribute, empty): quiet underlined words. */
const toolClass = "cursor-pointer underline underline-offset-4 disabled:cursor-not-allowed disabled:opacity-45";

type Stage = ChallengeDetail["checkpoints"][number];
const ITEM_BATCH_SIZE = 12;
const STAGE_PICKER_INITIAL_ITEMS = 6;
export interface ChallengeItemTools {
  scope: CatalogScope;
  members?: Member[];
  onAdd: (items: ChallengeItemInput[]) => Promise<void>;
  onUpdate: (id: Id, payload: Record<string, unknown>) => Promise<void>;
  onRemove: (id: Id) => Promise<void>;
}
const stageInput = (stage: Stage): CheckpointInput => ({id: stage.id, title: stage.title, kind: stage.kind ?? "session", startsAt: stage.opensAt ?? null, dueAt: stage.dueAt ?? null, description: stage.description ?? null});

export function CheckpointPlanner({ challenge, entries = [], itemTools, onSaveCheckpoints, onAssign, onSaveSettings }: {
  challenge: ChallengeDetail; entries?: Entry[]; itemTools?: ChallengeItemTools;
  /** Saves challenge settings (the check-in grouping lives in `trackingSettings.picker`). */
  onSaveSettings?: (payload: Record<string, unknown>) => Promise<unknown>;
  onSaveCheckpoints: (checkpoints: CheckpointInput[]) => Promise<void>;
  onAssign: (assignments: Array<{itemId: Id; checkpointId: Id | null; position: number}>) => Promise<void>;
}) {
  const t = useTranslations("checkpointPlanner");
  const ta = useTranslations("adminChallenge");
  const ti = useTranslations("cineItems");
  const to = useTranslations("organise");
  const tg = useTranslations("checkinGroups");
  const propertyName = useNativePropertyName();
  const f = useGoaFormat();
  const locked = challenge.status === "closed";
  const autoDays = challenge.checkpoints.some((stage) => stage.kind === "day");
  const stages = [...challenge.checkpoints].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const items = [...challenge.items].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const [visibleItems, setVisibleItems] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [editingStage, setEditingStage] = useState<Stage | "new" | null>(null);
  const [assigning, setAssigning] = useState<Stage | null>(null);
  const [movingItem, setMovingItem] = useState<ChallengeItem | null>(null);
  const [editingItem, setEditingItem] = useState<ChallengeItem | null>(null);
  const [addingItems, setAddingItems] = useState(false);
  const [organising, setOrganising] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Distributing and emptying change every stage at once, so each first says what it does.
  const [asking, setAsking] = useState<"distribute" | "empty" | null>(null);
  // A check-in with items can have its picker grouped by a library property ("Group in the check-in").
  const checkin = Boolean(challenge.entryTypes && sessionSpecOf(challenge));
  const [groupingOpen, setGroupingOpen] = useState(false);
  const propertyLibraries = !locked && (challenge.submissionMode === "item" || checkin) ? challenge.libraries ?? [] : [];
  const propertiesByKind = useLibrariesProperties(propertyLibraries);
  const showGrouping = checkin && !locked && Boolean(onSaveSettings) && items.length > 0 && Boolean(challenge.libraries?.length);
  const stageTitles = new Map(stages.map((stage) => [stage.id, stage.title]));
  const organiseInput = !locked && challenge.submissionMode === "item" ? {
    // Every item takes part, logged or not: a new order never touches what was recorded for an item.
    ...organiseFromItems(items, propertiesByKind, new Set(), propertyName),
    notes: Object.fromEntries(items.flatMap((item) => {
      const stage = item.checkpointId ? stageTitles.get(item.checkpointId) : undefined;
      return stage ? [[item.id, stage]] : [];
    })),
  } : null;
  const showOrganise = organiseInput && canOrganise(organiseInput);
  const showAdd = !locked && itemTools && Boolean(challenge.libraries?.length);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(null); setSuccess(null);
    try { await action(); } catch (cause) { setError(f.error(cause)); } finally { setBusy(false); }
  }
  function reorderStage(index: number, delta: number) {
    const next = [...stages]; [next[index], next[index + delta]] = [next[index + delta], next[index]];
    void run(() => onSaveCheckpoints(next.map(stageInput)));
  }
  function organise(strategy: OrderStrategy) {
    const next = applyOrder(items.map((item, position) => ({key: item.id, checkpointId: item.checkpointId ?? null, position})), strategy);
    return run(() => onAssign(next.map((item, position) => ({itemId: item.key, checkpointId: item.checkpointId, position}))));
  }
  /** Every stage stays, emptied: its items go back to the list, in the order they had. */
  function emptyStages() {
    return run(() => onAssign(items.map((item, position) => ({ itemId: item.id, checkpointId: null, position }))));
  }
  function applyOrganisedOrder(order: string[]) {
    return run(async () => {
      const stageOf = new Map(items.map((item) => [item.id, item.checkpointId ?? null]));
      await onAssign(order.map((itemId, position) => ({ itemId, checkpointId: stageOf.get(itemId) ?? null, position })));
      setOrganising(false);
      setSuccess(to("applied"));
    });
  }
  function itemRows(list: ChallengeItem[], key = "unassigned") {
    const limit = visibleItems[key] ?? ITEM_BATCH_SIZE;
    return (
      <ul className="divide-y divide-[var(--line)]">
        {list.slice(0, limit).map((item) => (
          <li key={item.id} className="flex min-h-14 items-center gap-3 py-2">
            <StateButton type="button" className="min-w-0 flex-1 cursor-pointer py-1 text-left transition-opacity hover:opacity-75" onClick={() => setEditingItem(item)}>
              <span className="block text-sm font-medium">{item.title}</span>
              <span className="block text-xs text-[var(--muted)]">{[item.catalogItem?.author, item.catalogItem?.year, formatRuntime(item.catalogItem?.runtimeMinutes)].filter(Boolean).join(" · ")}</span>
            </StateButton>
            {!locked && !autoDays && stages.length ? <StateButton type="button" className={rowIconClass} aria-label={t("moveItem", { title: item.title })} onClick={() => setMovingItem(item)}><SlidersIcon className="h-4 w-4" /></StateButton> : null}
          </li>
        ))}
        {list.length > limit ? (
          <li>
            <ListMoreButton onClick={() => setVisibleItems((current) => ({ ...current, [key]: limit + ITEM_BATCH_SIZE }))}>
              {ta("showMoreItems", { count: Math.min(ITEM_BATCH_SIZE, list.length - limit) })}
            </ListMoreButton>
          </li>
        ) : null}
      </ul>
    );
  }
  const stageIds = new Set(stages.map((stage) => stage.id));
  const canDistribute = !locked && !autoDays && stages.length > 1;
  const canEmpty = !locked && !autoDays && stages.length > 0;
  const loose = items.filter((item) => !item.checkpointId || !stageIds.has(item.checkpointId));
  return <div className="mx-auto max-w-2xl">
    <div className="mb-7 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2">
      <h1 className="text-3xl font-medium tracking-[-0.045em] sm:text-4xl">{t("title")}</h1>
      {showAdd ? (
        <div className="flex items-center gap-2">
          {showAdd ? <StateButton type="button" aria-label={ti("addItems")} title={ti("addItems")} onClick={() => setAddingItems(true)} className="grid h-10 w-10 flex-none cursor-pointer place-items-center rounded-full bg-[var(--main)] text-white shadow-[var(--elevate-1)] transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25"><svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg></StateButton> : null}
        </div>
      ) : null}
      <p className="col-span-full text-sm leading-6 text-[var(--muted)]">{t("itemsDescription")}</p>
    </div>
    <StatusMessage error={error} success={success} />
    {autoDays ? <p className="mb-5 text-sm text-[var(--muted)]">{t("dailyAutoNote")}</p> : null}
    <div className="space-y-4">
      {/* No items at all (a fresh copy starts like this): the same quiet face as an empty updates panel. */}
      {!items.length ? <FaceEmptyState title={t("noItems")} /> : !stages.length || loose.length ? <section className="rounded-[20px] border border-[var(--line)] px-5 py-4 sm:px-6">
        <div className="mb-2 flex items-baseline justify-between gap-3"><h2 className="text-base font-medium">{stages.length ? t("unassigned") : t("allItems")}</h2><span className="text-xs text-[var(--muted)]">{t("itemsTally", {count: loose.length})}</span></div>
        {itemRows(loose)}
      </section> : null}
      {stages.map((stage, index) => {
        const list = items.filter((item) => item.checkpointId === stage.id);
        const expanded = open.has(stage.id);
        const when = stage.opensAt || stage.dueAt ? f.dateRange(stage.opensAt, stage.dueAt) : null;
        return <section key={stage.id} className="rounded-[20px] border border-[var(--line)] px-5 sm:px-6">
          <div className="flex items-center gap-2">
            <StateButton type="button" aria-expanded={expanded} onClick={() => setOpen((current) => {const next = new Set(current); if (next.has(stage.id)) next.delete(stage.id); else next.add(stage.id); return next;})} className="flex min-h-16 min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 text-left">
              <span className="text-xs tabular-nums text-[var(--muted)]">{index + 1}</span><span className="min-w-0 flex-1"><strong className="block text-sm font-medium">{stage.title}</strong><span className="block text-xs text-[var(--muted)]">{[when, t("itemsTally", {count: list.length})].filter(Boolean).join(" · ")}</span></span><ChevronIcon dir={expanded ? "up" : "down"} />
            </StateButton>
            {!locked && !autoDays ? <>
              <StateButton className={rowIconClass} type="button" disabled={busy || index === 0} onClick={() => reorderStage(index, -1)} aria-label={t("moveUp")}><ChevronIcon dir="up" /></StateButton>
              <StateButton className={rowIconClass} type="button" disabled={busy || index === stages.length - 1} onClick={() => reorderStage(index, 1)} aria-label={t("moveDown")}><ChevronIcon dir="down" /></StateButton>
              <StateButton className={rowIconClass} type="button" disabled={busy} onClick={() => setEditingStage(stage)} aria-label={t("stageSettings", {title: stage.title})}><SlidersIcon className="h-4 w-4" /></StateButton>
            </> : null}
          </div>
          {expanded ? <div className="border-t border-[var(--line)] pb-4">
            {stage.description ? <p className="my-3 text-sm text-[var(--muted)]">{stage.description}</p> : null}
            {list.length ? itemRows(list, stage.id) : null}
            {!locked && !autoDays ? (
              <Button variant="secondary" className="mt-3 w-full !rounded-full" onClick={() => setAssigning(stage)}>{t("chooseItems")}</Button>
            ) : null}
          </div> : null}
        </section>;
      })}
      {!locked && !autoDays ? <AddRow label={t("stageWord")} ariaLabel={t("addCheckpoint")} onClick={() => setEditingStage("new")} /> : null}
      {showOrganise || showGrouping || canDistribute || canEmpty ? <div className="flex flex-wrap gap-3 text-xs text-[var(--muted)]">
        {showOrganise ? <StateButton type="button" disabled={busy} className={toolClass} onClick={() => setOrganising(true)}>{to("button")}</StateButton> : null}
        {showGrouping ? <StateButton type="button" disabled={busy} className={toolClass} onClick={() => setGroupingOpen(true)}>{challenge.trackingSettings?.picker ? tg("buttonOn") : tg("button")}</StateButton> : null}
        {canDistribute ? <StateButton type="button" disabled={busy} className={toolClass} onClick={() => setAsking("distribute")}>{t("distribute")}</StateButton> : null}
        {canEmpty ? <StateButton type="button" disabled={busy || !items.some((item) => item.checkpointId && stageIds.has(item.checkpointId))} className={toolClass} onClick={() => setAsking("empty")}>{t("emptyStages")}</StateButton> : null}
      </div> : null}
    </div>
    {editingStage ? <StageEditor stage={editingStage === "new" ? undefined : editingStage} hasDeadline={Boolean(challenge.endsOn)} onCancel={() => setEditingStage(null)} onSave={async (value) => {await onSaveCheckpoints(editingStage === "new" ? [...stages.map(stageInput), value] : stages.map((stage) => stage.id === editingStage.id ? value : stageInput(stage))); setEditingStage(null);}} onRemove={editingStage === "new" ? undefined : async () => {await onSaveCheckpoints(stages.filter((stage) => stage.id !== editingStage.id).map(stageInput)); setEditingStage(null);}} /> : null}
    {assigning ? <StageItemsDialog stage={assigning} stages={stages} items={items} onCancel={() => setAssigning(null)} onSave={async (selected) => {await onAssign(items.map((item, position) => ({itemId: item.id, position, checkpointId: selected.has(item.id) ? assigning.id : item.checkpointId === assigning.id ? null : item.checkpointId ?? null}))); setAssigning(null); setOpen((current) => new Set([...current, assigning.id]));}} /> : null}
    {movingItem ? <MoveItemDialog item={movingItem} stages={stages} onCancel={() => setMovingItem(null)} onSave={async (checkpointId) => {await onAssign([{itemId: movingItem.id, position: movingItem.position ?? items.indexOf(movingItem), checkpointId}]); setMovingItem(null);}} /> : null}
    {addingItems && itemTools ? <AddItemsDialog members={itemTools.members ?? []} held={items.map((item) => ({ title: item.title, catalogItemId: item.catalogItem?.id }))} scope={itemTools.scope} libraries={challenge.libraries ?? []} checkpoints={autoDays ? undefined : stages} onClose={() => setAddingItems(false)} onAdd={async (added) => {await itemTools.onAdd(added); setAddingItems(false);}} /> : null}
    {asking === "distribute" ? (
      <DistributeDialog
        stages={stages}
        items={items}
        onClose={() => setAsking(null)}
        onApply={async (mode) => { await organise({ kind: "distribute", checkpointIds: stages.map((stage) => stage.id), mode }); setAsking(null); }}
      />
    ) : null}
    {asking === "empty" ? (
      <ConfirmDialog
        title={t("emptyStages")}
        body={t("emptyStagesBody")}
        confirmLabel={t("emptyStagesConfirm")}
        danger
        onClose={() => setAsking(null)}
        onConfirm={async () => { await emptyStages(); setAsking(null); }}
      />
    ) : null}
    {groupingOpen && onSaveSettings ? (
      <CheckinGroupsDialog
        items={items}
        properties={groupableProperties(propertiesByKind)}
        picker={challenge.trackingSettings?.picker}
        onClose={() => setGroupingOpen(false)}
        onSave={async (picker: CheckinPicker | null) => {
          const { picker: _previous, ...rest } = challenge.trackingSettings ?? {};
          void _previous;
          await onSaveSettings({ trackingSettings: parseProgressTracking(picker ? { ...rest, picker } : rest) });
          setSuccess(picker ? tg("saved") : tg("savedOff"));
        }}
      />
    ) : null}
    {organising && showOrganise && organiseInput ? (
      <OrganiseDialog input={organiseInput} busy={busy} onClose={() => setOrganising(false)} onApply={applyOrganisedOrder} />
    ) : null}
    {editingItem ? locked || !itemTools ? <ItemDetails item={editingItem} onClose={() => setEditingItem(null)} /> : <ItemEditorDialog item={{...editingItem.catalogItem, title: editingItem.title}} library={editingItem.catalogItem ? (challenge.libraries ?? []).find((library) => library.kind === editingItem.catalogItem?.kind) ?? null : null} maxTitleLength={200} onCancel={() => setEditingItem(null)} onSave={async (value) => {await itemTools.onUpdate(editingItem.id, value); setEditingItem(null);}} onRemove={{body: ta("itemRemoveConfirmWithEntries", {title: editingItem.title, count: entries.filter((entry) => itemIdForEntry(entry) === editingItem.id).length}), onConfirm: async () => {await itemTools.onRemove(editingItem.id); setEditingItem(null);}}} /> : null}
  </div>;
}

function StageEditor({stage, hasDeadline, onCancel, onSave, onRemove}: {stage?: Stage; hasDeadline: boolean; onCancel: () => void; onSave: (value: CheckpointInput) => Promise<void>; onRemove?: () => Promise<void>}) {
  const t = useTranslations("checkpointPlanner");
  const f = useGoaFormat();
  const [title, setTitle] = useState(stage?.title ?? "");
  const [description, setDescription] = useState(stage?.description ?? "");
  const initialStart = stage?.opensAt?.slice(0, 10) ?? "";
  const initialEnd = stage?.dueAt?.slice(0, 10) ?? "";
  const [starts, setStarts] = useState(initialStart);
  const [ends, setEnds] = useState(initialEnd);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = title !== (stage?.title ?? "") || description !== (stage?.description ?? "") || starts !== initialStart || ends !== initialEnd;
  return <FormDialog title={stage ? stage.title : t("addCheckpoint")} dirty={dirty} busy={busy} error={error} onCancel={onCancel} submitDisabled={!title.trim() || Boolean(starts && ends && ends < starts) || !dirty} onSubmit={async () => {setBusy(true); setError(null); try {await onSave({...(stage ? {id: stage.id} : {}), title: title.trim(), kind: stage?.kind ?? "session", description: description.trim() || null, startsAt: starts === initialStart ? stage?.opensAt ?? null : starts || null, dueAt: ends === initialEnd ? stage?.dueAt ?? null : ends || null});} catch (cause) {setError(f.error(cause)); setBusy(false);}}} onDelete={onRemove ? {body: t("removeStageBody"), onConfirm: onRemove} : undefined}>
    <Field label={t("cpTitle")}><input className={inputClass} value={title} maxLength={160} required onChange={(event) => setTitle(event.target.value)} /></Field>
    <Field label={t("cpDescription")}><textarea className={inputClass} value={description} maxLength={2000} rows={3} onChange={(event) => setDescription(event.target.value)} /></Field>
    {hasDeadline || initialStart || initialEnd ? <div className="grid gap-4 sm:grid-cols-2"><Field label={t("cpStarts")}><input className={inputClass} type="date" value={starts} onChange={(event) => setStarts(event.target.value)} /></Field><Field label={t("cpDue")}><input className={inputClass} type="date" min={starts || undefined} value={ends} onChange={(event) => setEnds(event.target.value)} /></Field></div> : null}
  </FormDialog>;
}

function StageItemsDialog({stage, stages, items, onCancel, onSave}: {stage: Stage; stages: Stage[]; items: ChallengeItem[]; onCancel: () => void; onSave: (ids: Set<Id>) => Promise<void>}) {
  const t = useTranslations("checkpointPlanner");
  const ta = useTranslations("adminChallenge");
  const f = useGoaFormat();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STAGE_PICKER_INITIAL_ITEMS);
  const [selected, setSelected] = useState(new Set(items.filter((item) => item.checkpointId === stage.id).map((item) => item.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = items.some((item) => selected.has(item.id) !== (item.checkpointId === stage.id));
  const search = query.trim().toLocaleLowerCase();
  const matches = items.filter((item) => item.title.toLocaleLowerCase().includes(search));
  return <FormDialog title={t("itemsForStage", {title: stage.title})} dirty={dirty} busy={busy} error={error} onCancel={onCancel} submitDisabled={!dirty} stickyActions onSubmit={async () => {setBusy(true); try {await onSave(selected);} catch (cause) {setError(f.error(cause)); setBusy(false);}}}>
    <p className="text-sm text-[var(--muted)]">{t("chooseItemsHint")}</p>
    <Field label={t("searchItems")}><input className={inputClass} type="search" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(STAGE_PICKER_INITIAL_ITEMS); }} /></Field>
    <ul className="space-y-2">
      {matches.slice(0, limit).map((item) => (
        <li key={item.id}>
          <label aria-label={item.title} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-[var(--line)] p-3">
            <input type="checkbox" checked={selected.has(item.id)} onChange={(event) => {
              const checked = event.target.checked;
              setSelected((current) => {
                const next = new Set(current);
                if (checked) next.add(item.id);
                else next.delete(item.id);
                return next;
              });
            }} />
            <span className="min-w-0"><strong className="block text-sm font-medium">{item.title}</strong><small className="text-[var(--muted)]">{stages.find((candidate) => candidate.id === item.checkpointId)?.title ?? t("unassigned")}</small></span>
          </label>
        </li>
      ))}
      {matches.length > limit ? (
        <li className="border-t border-[var(--line)]">
          <ListMoreButton onClick={() => setLimit((current) => current + ITEM_BATCH_SIZE)}>
            {ta("showMoreItems", { count: Math.min(ITEM_BATCH_SIZE, matches.length - limit) })}
          </ListMoreButton>
        </li>
      ) : null}
    </ul>
  </FormDialog>;
}
function MoveItemDialog({item, stages, onCancel, onSave}: {item: ChallengeItem; stages: Stage[]; onCancel: () => void; onSave: (id: Id | null) => Promise<void>}) {
  const t = useTranslations("checkpointPlanner"); const f = useGoaFormat();
  const [stage, setStage] = useState(item.checkpointId ?? ""); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  return <FormDialog title={t("moveItem", {title: item.title})} dirty={stage !== (item.checkpointId ?? "")} busy={busy} error={error} onCancel={onCancel} submitDisabled={stage === (item.checkpointId ?? "")} onSubmit={async () => {setBusy(true); try {await onSave(stage || null);} catch (cause) {setError(f.error(cause)); setBusy(false);}}}><Field label={t("stageWord")}><Select ariaLabel={t("stageWord")} value={stage} onChange={setStage} options={[{value: "", label: t("unassigned")}, ...stages.map((candidate) => ({value: candidate.id, label: candidate.title}))]} /></Field></FormDialog>;
}
function ItemDetails({item, onClose}: {item: ChallengeItem; onClose: () => void}) {
  const t = useTranslations("cineItems");
  const data = item.catalogItem;
  const facts = [data?.author, data?.year, data?.pageCount != null ? t("pagesCount", {count: data.pageCount}) : null, formatRuntime(data?.runtimeMinutes), data?.mainGenre].filter((value) => value !== null && value !== undefined && value !== "");
  return <Dialog title={item.title} onClose={onClose}>{item.description ? <p className="mb-4 text-sm">{item.description}</p> : null}<p className="text-sm text-[var(--muted)]">{facts.join(" · ")}</p><dl className="mt-4 space-y-3">{data?.attributes?.map((attribute) => <div key={attribute.key}><dt className="text-xs text-[var(--muted)]">{attribute.label}</dt><dd className="text-sm">{attribute.type === "minutes" ? formatRuntime(Number(attribute.value)) : withUnit(String(attribute.value), attribute.unit)}</dd></div>)}</dl></Dialog>;
}

/**
 * Shares every item of the list between the stages, all of them (what was already in a stage may move), in
 * one of two ways: in blocks that keep the list's order (the order Organise sets), or dealt like cards. Every
 * stage gets the same amount where it can; the extras go to the last stages. The preview is what gets saved.
 */
function DistributeDialog({ stages, items, onClose, onApply }: {
  stages: Stage[];
  items: ChallengeItem[];
  onClose: () => void;
  onApply: (mode: DistributeMode) => Promise<void>;
}) {
  const t = useTranslations("checkpointPlanner");
  const [mode, setMode] = useState<DistributeMode>("blocks");
  const placed = applyOrder(items.map((item, position) => ({ key: item.id, checkpointId: item.checkpointId ?? null, position })), {
    kind: "distribute", checkpointIds: stages.map((stage) => stage.id), mode,
  });
  const titleOf = new Map(items.map((item) => [item.id, item.title]));
  return (
    <FormDialog title={t("distribute")} dirty={false} busy={false} onCancel={onClose} onSubmit={() => onApply(mode)} submitLabel={t("distributeConfirm")}>
      <p className="text-sm leading-6 text-[var(--muted)]">{t("distributeIntro", { items: items.length, stages: stages.length })}</p>
      <SelectableCards<DistributeMode>
        value={mode}
        onChange={setMode}
        columns={1}
        options={[
          { value: "blocks", label: t("distributeBlocks"), hint: t("distributeBlocksHint") },
          { value: "cards", label: t("distributeCards"), hint: t("distributeCardsHint") },
        ]}
      />
      <div>
        <p className="mb-2 text-[13px] font-medium text-[var(--ink)]">{t("distributePreview")}</p>
        <ul className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)]">
          {stages.map((stage) => {
            const mine = placed.filter((row) => row.checkpointId === stage.id);
            return (
              <li key={stage.id} className="flex items-baseline gap-3 px-3.5 py-2.5 text-sm">
                <span className="w-28 flex-none truncate font-medium">{stage.title}</span>
                <span className="w-16 flex-none text-xs tabular-nums text-[var(--muted)]">{t("itemCount", { count: mine.length })}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-[var(--muted)]">{mine.map((row) => titleOf.get(row.key)).join(", ")}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </FormDialog>
  );
}
