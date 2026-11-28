"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";

import { API_PATHS, apiRequest } from "./api";
import { useCsrf } from "./csrf";
import { FormDialog } from "./dialog";
import { ItemEditorDialog } from "./item-editor-dialog";
import { useGoaFormat } from "./format";
import { type CatalogScope, LibraryPills, libraryChoices, librarySuggestions } from "./libraries";
import {
  bodyFromValues,
  PropertyInputs,
  type PropertyValues,
  useLibraryProperties,
} from "./property-inputs";
import type { CatalogItem, CatalogLibrary, Id } from "./types";
import { Button, cx, Field, inputClass, ListMoreButton, modalIconButtonClass } from "./ui";

/** Mirrors the server's `BULK_CATALOG_ADD_MAX`. */
const BULK_MAX = 200;

/** One item being written in the add dialog. */
interface Draft {
  key: number;
  title: string;
  values: PropertyValues;
}
let draftKeys = 0;
function newDraft(): Draft {
  draftKeys += 1;
  return { key: draftKeys, title: "", values: {} };
}

interface PossibleMatch {
  id: Id;
  title: string;
  year: number | null;
  author: string | null;
}

/**
 * Add one item to a library, with the choice made explicit: type a title, see
 * what's already there, and either reuse it or create a new one. A title never
 * merges two items on its own, in any library: each new one gets its own id.
 */
export function AddCatalogItemDialog({
  scope,
  libraries,
  initialKind,
  onCancel,
  onAdded,
}: {
  scope: CatalogScope;
  libraries: CatalogLibrary[];
  initialKind?: string | null;
  onCancel: () => void;
  /** `bulk` is set when several titles went in at once ("Add several at once"). */
  onAdded: (result: { id?: Id; reused: boolean; bulk?: { added: number; skipped: number } }) => void;
}) {
  const t = useTranslations("catalogAdd");
  const f = useGoaFormat();
  const csrf = useCsrf();
  const choices = useMemo(() => libraryChoices(libraries), [libraries]);
  const suggestions = useMemo(() => librarySuggestions(libraries), [libraries]);
  // Nothing is chosen for someone with no library yet: they pick a suggestion to start one.
  const [kind, setKind] = useState<string | null>(() => (initialKind && choices.some((choice) => choice.kind === initialKind) ? initialKind : choices[0]?.kind ?? null));
  const choice = [...choices, ...suggestions].find((entry) => entry.kind === kind) ?? null;
  const { properties, error: propertiesError } = useLibraryProperties(choice);
  // One item to start; "one more item" adds another full form (title and properties) below.
  const [drafts, setDrafts] = useState<Draft[]>(() => [newDraft()]);
  const title = drafts[0]?.title ?? "";
  const values = drafts[0]?.values ?? {};
  const many = drafts.length > 1;
  const filled = drafts.filter((draft) => draft.title.trim());
  const formRef = useRef<HTMLDivElement>(null);
  // The item whose title takes the cursor once the list re-renders (after adding one).
  const focusDraft = useRef<number | null>(null);
  useEffect(() => {
    if (focusDraft.current === null) return;
    formRef.current?.querySelectorAll<HTMLInputElement>("input[data-item-title]")[focusDraft.current]?.focus();
    focusDraft.current = null;
  }, [drafts]);
  // Suggestions are remembered with the query they answer, so a stale list never shows under a newer title.
  const [found, setFound] = useState<{ query: string; libraryKey: string; items: PossibleMatch[] }>({ query: "", libraryKey: "", items: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // What already looks like this title — refreshed a beat after typing stops.
  const query = title.trim();
  const libraryKey = choice ? `${choice.id ?? ""}:${choice.kind}` : "";
  useEffect(() => {
    if (many || query.length < 2 || !choice) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const path = API_PATHS.catalogWorkspace(scope).search(choice.id ? { libraryId: choice.id, title: query } : { kind: choice.kind, title: query });
      apiRequest<{ items: PossibleMatch[] }>(path, { signal: controller.signal })
        .then((response) => setFound({ query, libraryKey, items: response.items }))
        .catch(() => undefined);
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [many, query, libraryKey, choice, scope]);
  const matches = !many && query.length >= 2 && found.query === query && found.libraryKey === libraryKey ? found.items : [];

  const dirty = drafts.some((draft) => Boolean(draft.title.trim()) || Object.values(draft.values).some(Boolean));

  function patchDraft(index: number, patch: Partial<Draft>) {
    setDrafts((current) => current.map((draft, at) => (at === index ? { ...draft, ...patch } : draft)));
  }
  function addDraft() {
    setDrafts((current) => [...current, newDraft()]);
    focusDraft.current = drafts.length;
  }
  function removeDraft(index: number) {
    setDrafts((current) => current.filter((_, at) => at !== index));
  }

  async function submitMany() {
    if (!filled.length) { setError(t("titlesRequired")); return; }
    if (filled.length > BULK_MAX) { setError(t("titlesTooMany", { max: BULK_MAX })); return; }
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      const items = filled.map((draft) => {
        const { native, attributes } = bodyFromValues(properties ?? [], draft.values, "create");
        return { title: draft.title.trim(), ...native, ...(Object.keys(attributes).length ? { attributes } : {}) };
      });
      const body = { ...(choice.id ? { libraryId: choice.id } : { kind: choice.kind }), items };
      const result = await apiRequest<{ added: number; skipped: number }>(API_PATHS.catalogWorkspace(scope).bulk, { method: "POST", body, csrfToken: csrf });
      onAdded({ reused: false, bulk: result });
    } catch (cause) {
      setError(f.error(cause));
      setBusy(false);
    }
  }

  async function submit(useExistingId?: Id) {
    const name = title.trim();
    if (!name && !useExistingId) { setError(t("titleRequired")); return; }
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      const { native, attributes } = bodyFromValues(properties ?? [], values, "create");
      const body: Record<string, unknown> = {
        ...(choice.id ? { libraryId: choice.id } : { kind: choice.kind }),
        title: name || matches.find((match) => match.id === useExistingId)?.title,
        ...(useExistingId ? { useExistingId } : { ...native, ...(Object.keys(attributes).length ? { attributes } : {}) }),
      };
      const created = await apiRequest<{ id: Id }>(API_PATHS.catalogWorkspace(scope).items, { method: "POST", body, csrfToken: csrf });
      onAdded({ id: created.id, reused: Boolean(useExistingId) });
    } catch (cause) {
      setError(f.error(cause));
      setBusy(false);
    }
  }

  return (
    <FormDialog
      title={t("title")}
      dirty={dirty}
      busy={busy}
      error={error ?? propertiesError}
      onCancel={onCancel}
      onSubmit={() => (many ? submitMany() : submit())}
      submitLabel={many && filled.length ? t("addMany", { count: filled.length }) : t("add")}
      submitDisabled={!properties || !choice}
      stickyActions
    >
      {choices.length + suggestions.length > 1 ? (
        <Field label={t("libraryLabel")} plain>
          <LibraryPills
            choices={choices}
            suggestions={suggestions}
            kind={kind}
            label={t("libraryLabel")}
            onPick={(entry) => { setKind(entry.kind); setDrafts((current) => current.map((draft) => ({ ...draft, values: {} }))); }}
          />
        </Field>
      ) : null}

      <div ref={formRef} className="flex flex-col">
        {drafts.map((draft, index) => (
          <section key={draft.key} className={index ? "mt-6 flex flex-col gap-5 border-t border-[var(--line)] pt-5" : "flex flex-col gap-5"}>
            {many ? (
              <div className="-mb-2 flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-medium text-[var(--muted)]">{t("itemNumber", { number: index + 1 })}</h3>
                {/* Same box and offset as the modal's close button, so both icons share one right edge. */}
                <button type="button" className={cx("-mr-1.5 grid size-8 flex-none place-items-center", modalIconButtonClass)} aria-label={t("removeItem")} onClick={() => removeDraft(index)}>
                  <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7.5" /><path d="M6.75 10h6.5" /></svg>
                </button>
              </div>
            ) : null}
            <Field label={t("titleLabel")}>
              <input
                className={inputClass}
                value={draft.title}
                maxLength={300}
                required={index === 0}
                data-item-title=""
                placeholder={t("titlePlaceholder")}
                onChange={(event) => patchDraft(index, { title: event.target.value })}
              />
            </Field>

            {index === 0 && matches.length ? (
              <div className="rounded-2xl border border-[var(--warn-line)] bg-[var(--warn-soft)]/60 p-4">
                <h3 className="mb-3 text-sm font-medium text-[var(--warn)]">{t("matchesTitle")}</h3>
                <ul className="space-y-1.5">
                  {matches.map((match) => (
                    <li key={match.id} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--paper)] px-3 py-2">
                      <span className="min-w-0 truncate text-sm">
                        <span className="block truncate">{match.title}</span>
                        <span className="block truncate text-xs text-[var(--muted)]">{[match.year, match.author].filter((value) => value !== null && value !== undefined && value !== "").join(" · ")}</span>
                      </span>
                      <Button variant="secondary" className="flex-none" disabled={busy} onClick={() => void submit(match.id)}>{t("useThis")}</Button>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-[var(--muted)]">{t("orCreateNew")}</p>
              </div>
            ) : null}

            {properties ? <PropertyInputs properties={properties} values={draft.values} onChange={(key, value) => setDrafts((current) => current.map((entry, at) => (at === index ? { ...entry, values: { ...entry.values, [key]: value } } : entry)))} /> : (
              <p className="text-sm text-[var(--muted)]">{t("loadingProperties")}</p>
            )}
          </section>
        ))}
      </div>
      {many ? <p className="-mt-2 text-xs leading-5 text-[var(--muted)]">{t("titlesHint")}</p> : null}
      <ListMoreButton onClick={addDraft}>{t("anotherItem")}</ListMoreButton>

    </FormDialog>
  );
}

/** Edit an item's title, its library's properties and where it came from — one form whether a property is a built-in column or a custom one. */
export function EditCatalogItemDialog({
  scope,
  item,
  libraries,
  onCancel,
  onSaved,
  onRemove,
}: {
  scope: CatalogScope;
  item: CatalogItem;
  libraries: CatalogLibrary[];
  onCancel: () => void;
  onSaved: () => void;
  /** Takes the item out of the catalogue (to the bin). Offered at the foot of the form, after a second click. */
  onRemove?: () => Promise<void>;
}) {
  const tCat = useTranslations("catalog");
  const csrf = useCsrf();
  const library = libraryChoices(libraries).find((entry) => entry.kind === item.kind) ?? null;
  return (
    <ItemEditorDialog
      item={item}
      library={library}
      maxTitleLength={300}
      onCancel={onCancel}
      onSave={async (body) => {
        await apiRequest(API_PATHS.catalogWorkspace(scope).item(item.id), { method: "PATCH", body, csrfToken: csrf });
        onSaved();
      }}
      onRemove={onRemove ? { body: tCat("removeBody", { title: item.title }), onConfirm: onRemove } : undefined}
    />
  );
}
