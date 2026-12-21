"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useState } from "react";

import { apiRequest } from "../api";
import { copyText } from "../clipboard";
import { ConfirmDialog, Dialog } from "../dialog";
import { useGoaFormat } from "../format";
import { Segmented } from "../Segmented";
import { StateButton } from "../state-button";
import type { PlatformSection } from "../types";
import { BackButton, cx, FaceEmptyState, LinkPill, Select, StatusMessage } from "../ui";

/*
 * `/admin`, the platform console. Internal, so its words are Portuguese only (like the server's errors).
 * Metadata only: counts, dates and who-did-what, never what people wrote in their groups.
 */

interface Summary {
  windowDays: number;
  accounts: number;
  activePeople: number;
  returningPeople: number;
  challengesOpen: number;
  challengesUsed: number;
  feedbackReceived: number;
  feedbackBlocked: number;
  weekly: Array<{ week: string; accountsCreated: number; entriesRecorded: number }>;
}
interface Insights {
  windowDays: number;
  creation: {
    challengesCreated: number; copiedFromTemplate: number; copiedFromChallenge: number;
    byRecipe: Array<{ recipe: string; count: number }>;
    customization: { librariesCreated: number; sharedResponseTypesCreated: number; externalRecommendersSaved: number; itemsScheduled: number };
    firstRecord: { challengesCreated: number; withFirstRecord: number; medianHoursToFirstRecord: number | null };
  };
}
interface Person {
  id: string;
  name: string;
  username: string;
  email: string | null;
  createdAt: string;
  disabledAt: string | null;
  deactivatedAt: string | null;
  deletedAt: string | null;
  platformAdmin: boolean;
  signIn: { password: boolean; google: boolean };
  lastSeenAt: string | null;
  groupsMember: number;
  groupsOwned: number;
  activeSessions: number;
  resetLinkExpiresAt: string | null;
}
interface FeedbackItem {
  id: string;
  createdAt: string;
  area: string;
  goal: string;
  impact: string;
  succeeded: boolean | null;
  ease: number | null;
  friction: string | null;
  wish: string | null;
  route: string | null;
  locale: string | null;
  username: string | null;
}
interface SystemInfo {
  databaseBytes: number;
  tables: Array<{ name: string; bytes: number }>;
  deletionsByKind: Array<{ kind: string; count: number }>;
}

/** Neon's free plan: the line the database bar is drawn against. */
const DATABASE_BUDGET_BYTES = 512 * 1024 * 1024;
const IDLE_DAYS = 30;

const SECTIONS: Array<{ id: PlatformSection; label: string }> = [
  { id: "summary", label: "Resumo" },
  { id: "people", label: "Pessoas" },
  { id: "feedback", label: "Feedback" },
  { id: "usage", label: "Uso" },
  { id: "system", label: "Sistema" },
];

const muted = "text-[var(--muted)]";
const h2 = "text-[17px] font-medium tracking-tight";
/** The one filter drop-down under a section title (People, Feedback): a pill as tall as the search box. */
const filterSelect = "h-9 w-48";

/** ‹ n de m › under a paged list (People, Feedback); hidden when everything fits on one page. */
function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  const arrow = "grid h-9 w-9 cursor-pointer place-items-center rounded-full border border-[var(--line)] text-lg leading-none text-[var(--ink)] transition hover:bg-[var(--hover)] disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent";
  return (
    <nav className="mt-4 flex items-center justify-center gap-3" aria-label="Páginas">
      <StateButton type="button" className={arrow} onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Página anterior">‹</StateButton>
      <span className={cx("text-xs tabular-nums", muted)}>{page} de {pages}</span>
      <StateButton type="button" className={arrow} onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label="Próxima página">›</StateButton>
    </nav>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

function formatWhen(value: string | null): string {
  if (!value) return "nunca";
  const date = new Date(value);
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (days < 1 && new Date().toDateString() === date.toDateString()) return `hoje, ${time}`;
  if (days < 2) return "ontem";
  if (days < 30) return `há ${days} dias`;
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function signInLabel(person: Person): string {
  if (person.signIn.password && person.signIn.google) return "Senha e Google";
  if (person.signIn.google) return "Google";
  return person.signIn.password ? "Senha" : "Nenhum";
}

type PersonState = "active" | "idle" | "disabled" | "deactivated" | "deleted";

function personState(person: Person): PersonState {
  if (person.deletedAt) return "deleted";
  if (person.disabledAt) return "disabled";
  if (person.deactivatedAt) return "deactivated";
  const seen = new Date(person.lastSeenAt ?? person.createdAt).getTime();
  return Date.now() - seen > IDLE_DAYS * 86_400_000 ? "idle" : "active";
}

/** Each state is a coloured dot in the list; its name rides along for screen readers and on hover. */
const STATE_DOT: Record<PersonState, { label: string; tone: string }> = {
  active: { label: "Ativa", tone: "border-[2.5px] border-[var(--main)]" },
  idle: { label: "Parada há mais de 30 dias", tone: "border-[2.5px] border-[var(--muted)]" },
  disabled: { label: "Desativada pela administração", tone: "border-[2.5px] border-[var(--danger)]" },
  deactivated: { label: "Pausada pela própria pessoa", tone: "border-[2.5px] border-[var(--control-line)]" },
  deleted: { label: "Excluída", tone: "border-[2.5px] border-[var(--line)]" },
};

function StateDot({ state }: { state: PersonState }) {
  const dot = STATE_DOT[state];
  return (
    <span className="inline-flex h-5 w-5 items-center justify-center" title={dot.label}>
      <span aria-hidden="true" className={cx("h-2.5 w-2.5 rounded-full", dot.tone)} />
      <span className="sr-only">{dot.label}</span>
    </span>
  );
}

/**
 * Impact chips are loud on purpose: a solid colour with white text, the same in light and dark (the dark theme's
 * own red and amber are pale, and white would vanish on them), so "Bloqueou" jumps out of a long list.
 */
const IMPACT: Record<string, { label: string; tone: string; order: number }> = {
  blocked: { label: "Bloqueou", tone: "bg-[#a13c37] text-white", order: 0 },
  effort: { label: "Deu trabalho", tone: "bg-[#805618] text-white", order: 1 },
  minor: { label: "Incômodo pequeno", tone: "bg-[#53655d] text-white", order: 2 },
  idea: { label: "Ideia", tone: "bg-[#20735e] text-white", order: 3 },
};

const DELETION_KIND: Record<string, string> = {
  account: "Contas",
  group: "Grupos",
  challenge: "Desafios",
  entry: "Registros",
  catalog_item: "Itens de biblioteca",
  catalog_attribute_def: "Propriedades de biblioteca",
};

/** The creator's own names for its starting points (`createChallenge.recipes`), kept here as the console is pt-only. */
const RECIPE_LABEL: Record<string, string> = {
  cinema: "Filmes e séries",
  bookshelf: "Livros",
  library: "Clube de leitura",
  habit: "Hábito diário",
  tables: "Lugares",
  custom: "Sua própria lista",
  progress: "Progresso diário",
};

function Chip({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs", tone)}>{children}</span>;
}

/** Beside the name of whoever runs the platform: a checkmark made of two leaves, a mark of Goa's own. */
function AdminMark({ className }: { className: string }) {
  return (
    <span title="Admin" className={cx("flex-none text-[var(--main)]", className)}>
      <svg viewBox="0 0 24 24" className="h-full w-full" fill="currentColor" aria-hidden="true">
        <path d="M9 20.9C4.7 19.7 2 16.6 1.5 11.9c4.5 1 7.2 4.1 7.5 9Z" />
        <path d="M9.9 21.2C9 13.3 13.6 5.9 22.6 2.9c.2 9.5-5.1 16.7-12.7 18.3Z" />
      </svg>
      <span className="sr-only">Admin</span>
    </span>
  );
}

function Stat({ label, value, of, hint, hintTone, onClick }: {
  label: string; value: ReactNode; of?: string; hint?: string; hintTone?: string; onClick?: () => void;
}) {
  const body = (
    <>
      <p className={cx("text-[13px]", muted)}>{label}</p>
      <p className="mt-2 text-4xl font-light tabular-nums tracking-[-0.04em]">
        {value}
        {of ? <span className={cx("ml-2 text-[15px] tracking-normal", muted)}>{of}</span> : null}
      </p>
      {hint ? <p className={cx("mt-1 text-xs", hintTone ?? muted)}>{hint}</p> : null}
    </>
  );
  const shell = "block w-full px-4 py-5 text-left sm:px-6 xl:first:pl-0";
  return onClick
    ? <StateButton type="button" onClick={onClick} className={cx(shell, "group cursor-pointer [&_p:first-child]:group-hover:text-[var(--ink)]")}>{body}</StateButton>
    : <article className={shell}>{body}</article>;
}

function Loading() {
  return <p className={cx("py-10 text-sm", muted)} role="status">Carregando…</p>;
}

function useLoad<T>(path: string | null) {
  const f = useGoaFormat();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    apiRequest<T>(path)
      .then((next) => { if (live) { setData(next); setError(null); } })
      .catch((cause: unknown) => { if (live) setError(f.error(cause)); });
    return () => { live = false; };
  }, [path, tick, f]);
  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { data, error, reload };
}

export function PlatformScreen({ section, onSection, viewerId, csrfToken, onBack, backLabel }: {
  section: PlatformSection;
  onSection: (section: PlatformSection) => void;
  viewerId: string;
  csrfToken: string;
  onBack: () => void;
  backLabel: string;
}) {
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const query = `days=${days}`;
  const summary = useLoad<Summary>(`/api/admin/summary?${query}`);

  const windowControls = (
    <Segmented
      ariaLabel="Janela"
      className="w-56"
      value={days}
      onChange={setDays}
      options={[{ value: "7", label: "7 dias" }, { value: "30", label: "30 dias" }, { value: "90", label: "90 dias" }]}
    />
  );

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 pb-24 sm:px-6 sm:py-12">
      <BackButton onClick={onBack} label={backLabel} className="mb-6" />
      <div className="flex flex-col gap-8 lg:flex-row lg:gap-12">
        <nav aria-label="Seções da gestão" className="lg:w-40 lg:flex-none lg:pt-1.5">
          <ul className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:px-0 lg:pb-0">
            {SECTIONS.map((item) => {
              const active = item.id === section;
              return (
                <li key={item.id} className="flex-none">
                  <StateButton
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => onSection(item.id)}
                    className={cx(
                      "group flex min-h-10 w-full cursor-pointer items-center gap-2.5 whitespace-nowrap rounded-xl px-2 text-[15px] transition",
                      active ? "text-[var(--ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cx(
                        "h-1.5 w-1.5 flex-none rounded-full transition",
                        active ? "bg-[var(--main)]" : "bg-transparent group-hover:bg-[var(--line)]",
                      )}
                    />
                    {item.label}
                  </StateButton>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0 flex-1">
          {section === "summary" ? <SummarySection state={summary} controls={windowControls} onSection={onSection} /> : null}
          {section === "people" ? <PeopleSection viewerId={viewerId} csrfToken={csrfToken} onChanged={summary.reload} /> : null}
          {section === "feedback" ? <FeedbackSection /> : null}
          {section === "usage" ? <UsageSection query={query} controls={windowControls} /> : null}
          {section === "system" ? <SystemSection /> : null}
        </div>
      </div>
    </main>
  );
}

function SectionHeading({ title, description, action, below }: { title: string; description?: ReactNode; action?: ReactNode; below?: ReactNode }) {
  if (below) {
    return (
      <header className="mb-8">
        <h1 className="text-3xl font-medium tracking-[-0.045em]">{title}</h1>
        <div className="mt-4">{below}</div>
      </header>
    );
  }
  return (
    <header className="mb-6 flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
      <div>
        <h1 className="text-3xl font-medium tracking-[-0.045em]">{title}</h1>
        {description ? <p className={cx("mt-1.5 text-sm", muted)}>{description}</p> : null}
      </div>
      {action}
    </header>
  );
}

function SummarySection({ state, controls, onSection }: {
  state: { data: Summary | null; error: string | null };
  controls: ReactNode;
  onSection: (section: PlatformSection) => void;
}) {
  const data = state.data;
  return (
    <>
      <SectionHeading title="Resumo" below={controls} />
      <StatusMessage error={state.error} />
      {!data ? <Loading /> : (
        <div className="space-y-8">
          <div className="grid grid-cols-2 border-y border-[var(--line)] xl:grid-cols-4 xl:divide-x xl:divide-[var(--line)] [&>*:nth-child(-n+2)]:max-xl:border-b [&>*:nth-child(-n+2)]:max-xl:border-[var(--line)] [&>*:nth-child(odd)]:max-xl:border-r [&>*:nth-child(odd)]:max-xl:border-[var(--line)]">
            <Stat label="Pessoas ativas" value={data.activePeople} of={`de ${data.accounts}`} hint="registraram algo na janela" />
            <Stat label="Voltaram em 2+ dias" value={data.returningPeople} of={`de ${data.activePeople}`} hint="o melhor sinal de hábito" />
            <Stat label="Desafios em uso" value={data.challengesUsed} of={`de ${data.challengesOpen} abertos`} hint="com registro na janela" />
            <Stat
              label="Feedback recebido"
              value={data.feedbackReceived}
              hint={data.feedbackBlocked ? `${data.feedbackBlocked} bloqueou alguém` : "nada bloqueando"}
              hintTone={data.feedbackBlocked ? "text-[var(--danger)]" : undefined}
              onClick={() => onSection("feedback")}
            />
          </div>
          <WeeklyChart weekly={data.weekly} />
        </div>
      )}
    </>
  );
}

function WeeklyChart({ weekly }: { weekly: Summary["weekly"] }) {
  const max = Math.max(1, ...weekly.map((week) => week.entriesRecorded));
  return (
    <section className="rounded-[20px] border border-[var(--line)] p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={h2}>Registros por semana</h2>
        <span className={cx("flex items-center gap-3 text-xs", muted)}>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--main)]" />registros</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[var(--ink)]" />contas novas</span>
        </span>
      </div>
      <div className="mt-5 grid h-44 grid-cols-8 items-end gap-2 border-b border-[var(--line)] sm:gap-3">
        {weekly.map((week) => (
          <div key={week.week} className="relative flex h-full flex-col items-center justify-end gap-1" title={`${week.entriesRecorded} registros, ${week.accountsCreated} contas novas`}>
            <span className={cx("text-[11px] tabular-nums", muted)}>{week.entriesRecorded}</span>
            <div className="w-full max-w-9 rounded-t-md bg-[var(--main)]" style={{ height: `${Math.max(2, (week.entriesRecorded / max) * 128)}px` }} />
            {week.accountsCreated ? (
              <span
                className="absolute left-1/2 grid h-5 min-w-5 -translate-x-1/2 place-items-center rounded-full bg-[var(--ink)] px-1 text-[10px] font-medium text-[var(--paper)]"
                style={{ bottom: `${Math.max(2, (week.entriesRecorded / max) * 128) + 22}px` }}
              >
                +{week.accountsCreated}
              </span>
            ) : null}
          </div>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-8 gap-2 sm:gap-3">
        {weekly.map((week) => (
          <span key={week.week} className={cx("text-center text-[11px] tabular-nums", muted)}>
            {week.week.slice(8, 10)}/{week.week.slice(5, 7)}
          </span>
        ))}
      </div>
    </section>
  );
}

type PeopleFilter = "all" | "active" | "idle" | "off";

interface PeoplePage {
  page: number;
  pages: number;
  total: number;
  counts: Record<PeopleFilter, number>;
  /** More than the 600 newest accounts match: older ones are reached by searching. */
  capped: boolean;
  users: Person[];
}

function PeopleSection({ viewerId, csrfToken, onChanged }: { viewerId: string; csrfToken: string; onChanged: () => void }) {
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Person | null>(null);

  // Ask the server once typing pauses, from the first page.
  useEffect(() => {
    const timer = setTimeout(() => { setSearch(typed.trim()); setPage(1); }, 250);
    return () => clearTimeout(timer);
  }, [typed]);

  const query = new URLSearchParams({ filter, page: String(page), ...(search ? { q: search } : {}) }).toString();
  const { data, error, reload } = useLoad<PeoplePage>(`/api/admin/users?${query}`);
  const counts = data?.counts ?? { all: 0, active: 0, idle: 0, off: 0 };
  // The open modal follows the fresh row after an action; a row that left the page keeps its last copy.
  const current = selected ? data?.users.find((person) => person.id === selected.id) ?? selected : null;

  const filters: Array<{ id: PeopleFilter; label: string; dot?: PersonState }> = [
    { id: "all", label: `Todas · ${counts.all}` },
    { id: "active", label: `Ativas · ${counts.active}`, dot: "active" },
    { id: "idle", label: `Paradas · ${counts.idle}`, dot: "idle" },
    { id: "off", label: `Desativadas · ${counts.off}`, dot: "disabled" },
  ];

  return (
    <>
      <SectionHeading
        title="Pessoas"
        below={(
          <div className="flex flex-wrap items-center gap-1.5">
            <Select
              look="filter"
              ariaLabel="Filtro"
              className={filterSelect}
              value={filter}
              onChange={(next) => { setFilter(next); setPage(1); }}
              options={filters.map((item) => ({
                value: item.id,
                label: item.label,
                icon: item.dot ? <span aria-hidden="true" className={cx("h-2 w-2 flex-none rounded-full", STATE_DOT[item.dot].tone)} /> : undefined,
              }))}
            />
            <label className="w-full sm:ml-auto sm:w-64">
              <span className="sr-only">Buscar</span>
              <input
                type="search"
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                placeholder="Buscar nome ou @usuário"
                className="h-9 w-full rounded-full border border-[var(--line)] bg-transparent px-4 text-[13px] outline-none transition [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none placeholder:text-[var(--muted)] focus:border-[var(--field-focus)] focus:shadow-[0_0_0_2px_var(--field-halo)]"
              />
            </label>
          </div>
        )}
      />
      <StatusMessage error={error} />
      {!data ? <Loading /> : (
        <>
          <section className="overflow-hidden rounded-[20px] border border-[var(--line)]">
            {data.users.length ? (
              <ul className="divide-y divide-[var(--line)]">
                {data.users.map((person) => (
                  <li key={person.id}>
                    <StateButton
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => setSelected(person)}
                      title={person.resetLinkExpiresAt ? "Link de nova senha aberto" : undefined}
                      className={cx(
                        "grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 px-4 py-3 text-left transition hover:bg-[var(--hover)] sm:grid-cols-[auto_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)] sm:px-5",
                        // An open reset link keeps the row lit, as if hovered.
                        person.resetLinkExpiresAt && "bg-[var(--hover)]",
                      )}
                    >
                      <StateDot state={personState(person)} />
                      <span className="min-w-0">
                        <span className="flex h-5 items-center gap-1.5">
                          <span className="truncate text-sm">{person.name}</span>
                          {person.platformAdmin ? <AdminMark className="size-4" /> : null}
                          {person.resetLinkExpiresAt ? <span className="sr-only">link de nova senha aberto</span> : null}
                        </span>
                        <span className={cx("block truncate text-xs", muted)}>@{person.username}</span>
                      </span>
                      <span className={cx("hidden text-sm sm:block", muted)}>{signInLabel(person)}</span>
                      <span className={cx("hidden text-sm sm:block", muted)}>{formatWhen(person.lastSeenAt)}</span>
                    </StateButton>
                  </li>
                ))}
              </ul>
            ) : (
              <FaceEmptyState title="Ninguém por aqui." />
            )}
          </section>
          <Pager page={data.page} pages={data.pages} onPage={setPage} />
          {data.capped ? <p className={cx("mt-3 text-center text-xs", muted)}>Só as 600 contas mais recentes aparecem aqui. Busque para achar as outras.</p> : null}
        </>
      )}
      {current ? (
        <Dialog title={<span className="flex items-center gap-1.5"><StateDot state={personState(current)} />{current.name}{current.platformAdmin ? <AdminMark className="size-[18px]" /> : null}</span>} onClose={() => setSelected(null)}>
          <PersonPanel key={current.id} person={current} viewerId={viewerId} csrfToken={csrfToken} onChanged={() => { reload(); onChanged(); }} />
        </Dialog>
      ) : null}
    </>
  );
}

type PendingAction = { title: string; body: string; confirmLabel: string; danger?: boolean; run: () => Promise<unknown> };

/**
 * Reset links made in this tab, by person: the server keeps only a hash, so the address itself lives here and the modal
 * shows it again when reopened. Stale once the server no longer reports that same open link.
 */
const madeResetLinks = new Map<string, { url: string; expiresAt: string }>();

/** One of a person's account actions: a full-width row with a ›, red when it takes something away. */
function ActionRow({ children, danger, disabled, onClick }: { children: ReactNode; danger?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <StateButton
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cx(
        "flex w-full cursor-pointer items-center justify-between gap-3 py-3 text-left text-sm transition hover:opacity-75 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--main)]/25 disabled:cursor-not-allowed disabled:opacity-45",
        danger ? "text-[var(--danger)]" : "text-[var(--ink)]",
      )}
    >
      {children}
      <span aria-hidden="true" className={danger ? undefined : muted}>›</span>
    </StateButton>
  );
}

function PersonPanel({ person, viewerId, csrfToken, onChanged }: {
  person: Person; viewerId: string; csrfToken: string; onChanged: () => void;
}) {
  const f = useGoaFormat();
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(() => {
    const made = madeResetLinks.get(person.id);
    return made && made.expiresAt === person.resetLinkExpiresAt ? made : null;
  });
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const isSelf = person.id === viewerId;
  const state = personState(person);
  const post = (path: string, body: unknown) => apiRequest(path, { method: "POST", body, csrfToken });

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (cause) {
      setError(f.error(cause));
    } finally {
      setBusy(false);
    }
  }

  const makeLink = () => act(async () => {
    const created = await apiRequest<{ path: string; expiresAt: string }>("/api/admin/users/reset-link", { method: "POST", body: { userId: person.id }, csrfToken });
    const made = { url: `${window.location.origin}${created.path}`, expiresAt: created.expiresAt };
    madeResetLinks.set(person.id, made);
    setLink(made);
    setCopied(false);
  });
  const cancelLink = () => act(async () => {
    await post("/api/admin/users/reset-link/cancel", { userId: person.id });
    madeResetLinks.delete(person.id);
    setLink(null);
  });
  const copyLink = async () => {
    if (!link) return;
    try {
      await copyText(link.url);
      setCopied(true);
    } catch (cause) {
      setError(f.error(cause));
    }
  };

  const openLinkUntil = link?.expiresAt ?? person.resetLinkExpiresAt;
  const canReset = !isSelf && !person.platformAdmin && state !== "disabled" && state !== "deleted";

  return (
    <div className="space-y-6">
      <p className={cx("break-all text-sm", muted)}>
        {STATE_DOT[state].label}{person.platformAdmin ? " · Admin" : ""} · @{person.username} · {person.email ?? "sem e-mail"} · entra com {person.signIn.password && !person.signIn.google ? "senha" : signInLabel(person)}
      </p>
      {/* The three counts large, the dates on one line under them. */}
      <div>
        <dl className="grid grid-cols-3 rounded-2xl border border-[var(--line)]">
          <div className="border-r border-[var(--line)] flex flex-col-reverse p-3.5"><dt className={cx("mt-1.5 text-xs", muted)}>{person.activeSessions === 1 ? "sessão aberta" : "sessões abertas"}</dt><dd className="text-[1.75rem] font-extralight leading-none tabular-nums">{person.activeSessions}</dd></div>
          <div className="border-r border-[var(--line)] flex flex-col-reverse p-3.5"><dt className={cx("mt-1.5 text-xs", muted)}>{person.groupsMember === 1 ? "grupo" : "grupos"}</dt><dd className="text-[1.75rem] font-extralight leading-none tabular-nums">{person.groupsMember}</dd></div>
          <div className="flex flex-col-reverse p-3.5"><dt className={cx("mt-1.5 text-xs", muted)}>{person.groupsOwned === 1 ? "grupo criado" : "grupos criados"}</dt><dd className="text-[1.75rem] font-extralight leading-none tabular-nums">{person.groupsOwned}</dd></div>
        </dl>
        <p className={cx("mt-3 text-[13px]", muted)}>Criada em {formatDate(person.createdAt)} · vista {formatWhen(person.lastSeenAt)}</p>
      </div>

      {isSelf ? (
        <p className={cx("text-sm", muted)}>É a sua conta. Senha e sessões ficam em Você › Conta.</p>
      ) : (
        <>
          <div className="space-y-2.5">
            {openLinkUntil && (link || canReset) ? (
              <div className="space-y-2.5 rounded-2xl border border-[var(--line)] p-3">
                {/* The open link as the group's invite shows its own: copy, the address, a new one. One made elsewhere
                    (another tab, before a reload) can't be shown again, only replaced. */}
                <LinkPill url={link?.url ?? null} placeholder="Gere outro para copiar" copied={copied} busy={busy} onCopy={() => void copyLink()} onRenew={makeLink}
                  copyLabel="Copiar link" copiedLabel="Copiado" renewLabel="Gerar outro link" urlLabel="Link de nova senha" />
                <p className={cx("pl-3 text-xs leading-5", muted)}>
                  {new Date(openLinkUntil).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                  <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>1 uso
                  <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>Sai de todos os aparelhos.
                  <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
                  <StateButton type="button" onClick={cancelLink} disabled={busy} className="cursor-pointer underline underline-offset-2 hover:text-[var(--ink)]">Cancelar link</StateButton>
                </p>
              </div>
            ) : canReset ? (
              <StateButton type="button" onClick={makeLink} disabled={busy} className={cx("cursor-pointer text-sm underline underline-offset-2 hover:text-[var(--ink)]", muted)}>
                Nova senha
              </StateButton>
            ) : (
              <p className={cx("text-sm", muted)}>
                {person.platformAdmin ? "Contas de administração trocam a senha pela própria conta." : "Reative a conta para gerar um link."}
              </p>
            )}
          </div>

          {/* The account's actions as rows split by hairlines, each with a › like a list. */}
          <div className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
              <ActionRow
                disabled={busy || !person.activeSessions}
                onClick={() => setPending({
                  title: "Encerrar as sessões?",
                  body: `${person.name} sai de todos os aparelhos e precisa entrar de novo.`,
                  confirmLabel: "Encerrar sessões",
                  run: () => post("/api/admin/users/revoke-sessions", { userId: person.id }),
                })}
              >
                Encerrar sessões{person.activeSessions ? ` (${person.activeSessions})` : ""}
              </ActionRow>
              <ActionRow
                disabled={busy || Boolean(person.disabledAt && !person.platformAdmin)}
                onClick={() => setPending(person.platformAdmin ? {
                  title: "Tirar o acesso de administração?",
                  body: `${person.name} deixa de ver esta gestão.`,
                  confirmLabel: "Tirar acesso",
                  danger: true,
                  run: () => post("/api/admin/users/set-admin", { userId: person.id, platformAdmin: false }),
                } : {
                  title: "Dar acesso de administração?",
                  body: `${person.name} passa a ver esta gestão e pode gerar links de nova senha para outras pessoas.`,
                  confirmLabel: "Dar acesso",
                  run: () => post("/api/admin/users/set-admin", { userId: person.id, platformAdmin: true }),
                })}
              >
                {person.platformAdmin ? "Tirar acesso de administração" : "Tornar administradora"}
              </ActionRow>
              {person.platformAdmin ? null : person.disabledAt ? (
                <ActionRow disabled={busy} onClick={() => act(() => post("/api/admin/users/disable", { userId: person.id, disabled: false }))}>
                  Reativar conta
                </ActionRow>
              ) : (
                <ActionRow
                  danger
                  disabled={busy}
                  onClick={() => setPending({
                    title: "Desativar a conta?",
                    body: `${person.name} sai de todos os aparelhos e não consegue mais entrar até você reativar. Nada do que a pessoa fez é apagado.`,
                    confirmLabel: "Desativar",
                    danger: true,
                    run: () => post("/api/admin/users/disable", { userId: person.id, disabled: true }),
                  })}
                >
                  Desativar conta
                </ActionRow>
              )}
          </div>
        </>
      )}
      <StatusMessage error={error} />
      {pending ? (
        <ConfirmDialog
          title={pending.title}
          body={pending.body}
          confirmLabel={pending.confirmLabel}
          danger={pending.danger}
          onClose={() => setPending(null)}
          onConfirm={async () => {
            await pending.run();
            setPending(null);
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

type FeedbackFilter = "all" | keyof typeof IMPACT;

interface FeedbackPage {
  page: number;
  pages: number;
  total: number;
  counts: Record<string, number>;
  items: FeedbackItem[];
}

/**
 * The inbox is for reading: newest first, one drop-down narrows it to an impact. Each row holds only the three
 * required answers, who sent it and when; the rest opens in a read-only copy of the form.
 */
function FeedbackSection() {
  const [filter, setFilter] = useState<FeedbackFilter>("all");
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState<FeedbackItem | null>(null);
  const { data, error } = useLoad<FeedbackPage>(`/api/admin/feedback?${new URLSearchParams({ impact: filter, page: String(page) })}`);
  const shown = data?.items ?? [];
  const counts = data?.counts;
  const options = [
    { value: "all" as FeedbackFilter, label: `Todos · ${counts?.all ?? 0}` },
    ...Object.entries(IMPACT).map(([key, value]) => ({ value: key as FeedbackFilter, label: `${value.label} · ${counts?.[key] ?? 0}` })),
  ];

  return (
    <>
      <SectionHeading
        title="Feedback"
        below={<Select look="filter" ariaLabel="Impacto" className={filterSelect} value={filter} onChange={(next) => { setFilter(next); setPage(1); }} options={options} />}
      />
      <StatusMessage error={error} />
      {!data ? <Loading /> : (
        <section className="overflow-hidden rounded-[20px] border border-[var(--line)]">
          {shown.length ? (
            <ul className="divide-y divide-[var(--line)]">
              {shown.map((item) => {
                const impact = IMPACT[item.impact] ?? { label: item.impact, tone: "bg-[var(--wash)] text-[var(--muted)]", order: 9 };
                return (
                  <li key={item.id}>
                    <StateButton
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => setOpened(item)}
                      className="grid w-full cursor-pointer items-center gap-x-4 gap-y-1.5 px-4 py-3.5 text-left transition hover:bg-[var(--hover)] sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:px-5"
                    >
                      <span><Chip tone={impact.tone}>{impact.label}</Chip></span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{item.area}</span>
                        <span className={cx("block truncate text-sm", muted)}>{item.goal}</span>
                      </span>
                    </StateButton>
                  </li>
                );
              })}
            </ul>
          ) : <FaceEmptyState title={counts?.all ? "Nada com esse impacto." : "Nenhum feedback ainda."} />}
        </section>
      )}
      {data ? <Pager page={data.page} pages={data.pages} onPage={setPage} /> : null}
      {opened ? (
        <Dialog title={opened.username ? `@${opened.username}` : "Sem conta"} onClose={() => setOpened(null)}>
          <FeedbackReading item={opened} />
        </Dialog>
      ) : null}
    </>
  );
}

const IMPACT_ORDER = ["blocked", "effort", "minor", "idea"] as const;

/** One answered question of the read-only form: the question as the person saw it, then what they said. */
function Answer({ question, children }: { question: string; children: ReactNode }) {
  return (
    <div>
      <p className={cx("text-xs", muted)}>{question}</p>
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

const unanswered = <p className={cx("text-sm", muted)}>Sem resposta</p>;
/** A choice the person made, as the form showed it (an ink pill), and the ones they didn't, as faint outlines. */
const picked = "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]";
const notPicked = "border-dashed border-[var(--line)] text-[var(--muted)] opacity-70";

/**
 * The feedback form again, filled in and read-only: the same questions in the same order, the answers as plain
 * text instead of boxes, and the choices as pills with only the chosen one inked. Text is shown as text (never
 * as markup or links), with its line breaks kept.
 */
function FeedbackReading({ item }: { item: FeedbackItem }) {
  const t = useTranslations("feedbackPage");
  const text = (value: string | null) => value ? <p className="whitespace-pre-line break-words text-[15px] leading-6">{value}</p> : unanswered;
  const pill = (on: boolean, label: string) => (
    <span key={label} className={cx("inline-flex min-h-8 items-center rounded-full border px-3.5 text-sm", on ? picked : notPicked)}>{label}</span>
  );
  return (
    <div className="space-y-6">
      <p className={cx("text-xs", muted)}>
        {formatDateTime(item.createdAt)}
        {item.route ? <> · <span className="font-mono">{item.route}</span></> : null}
        {item.locale ? ` · ${item.locale}` : null}
      </p>
      <Answer question={t("q1")}>{text(item.area)}</Answer>
      <Answer question={t("q2")}>{text(item.goal)}</Answer>
      <Answer question={t("q3a")}>
        {item.succeeded === null ? <p className={cx("text-sm", muted)}>{t("partly")} ou sem resposta</p> : (
          <div className="flex flex-wrap gap-2">{pill(item.succeeded, t("yes"))}{pill(!item.succeeded, t("no"))}</div>
        )}
      </Answer>
      <Answer question={t("q3b")}>
        {item.ease === null ? unanswered : (
          <div className="flex gap-1.5">
            {[1, 2, 3, 4, 5].map((value) => (
              <span key={value} className={cx("grid h-9 w-9 place-items-center rounded-full border text-sm", item.ease === value ? picked : notPicked)}>{value}</span>
            ))}
          </div>
        )}
      </Answer>
      <Answer question={t("q4")}>{text(item.friction)}</Answer>
      <Answer question={t("q5")}>
        <div className="grid gap-2 sm:grid-cols-2">
          {IMPACT_ORDER.map((value) => (
            <span key={value} className={cx("inline-flex min-h-10 items-center rounded-full border px-4 text-sm", item.impact === value ? picked : notPicked)}>
              {t(`impact.${value}`)}
            </span>
          ))}
        </div>
      </Answer>
      <Answer question={t("q7")}>{text(item.wish)}</Answer>
    </div>
  );
}

function UsageSection({ query, controls }: { query: string; controls: ReactNode }) {
  const { data, error } = useLoad<Insights>(`/api/admin/insights?${query}`);
  const creation = data?.creation;
  const fromScratch = creation ? Math.max(0, creation.challengesCreated - creation.copiedFromTemplate - creation.copiedFromChallenge) : 0;
  const parts = creation ? [
    { label: "Do zero", count: fromScratch, tone: "bg-[var(--main)]" },
    { label: "De um modelo público", count: creation.copiedFromTemplate, tone: "bg-[var(--main-line)]" },
    { label: "Cópia de outro desafio", count: creation.copiedFromChallenge, tone: "bg-[var(--ink)]" },
  ] : [];
  const hours = creation?.firstRecord.medianHoursToFirstRecord ?? null;
  return (
    <>
      <SectionHeading title="Uso" below={controls} />
      <StatusMessage error={error} />
      {!creation ? <Loading /> : (
        <div className="space-y-8">
          <section className="rounded-[20px] border border-[var(--line)] p-5 sm:p-6">
            <h2 className={h2}>Como os desafios nascem</h2>
            <p className={cx("mt-0.5 text-sm", muted)}>{creation.challengesCreated} criados</p>
            <div className="mt-4 flex h-7 gap-[3px] overflow-hidden rounded-lg bg-[var(--wash)]">
              {parts.filter((part) => part.count).map((part) => (
                <span key={part.label} className={part.tone} style={{ flexGrow: part.count }} />
              ))}
            </div>
            <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {parts.map((part) => (
                <li key={part.label} className="inline-flex items-center gap-2">
                  <span className={cx("h-2.5 w-2.5 rounded-[3px]", part.tone)} aria-hidden="true" />
                  {part.label} · <span className="tabular-nums">{part.count}</span>
                </li>
              ))}
            </ul>
          </section>
          {/* Like the summary's numbers: open columns split by hairlines, no boxes. */}
          <div className="grid divide-y divide-[var(--line)] border-y border-[var(--line)] md:grid-cols-3 md:divide-x md:divide-y-0">
            <section className="py-5 md:px-6 md:first:pl-0 md:last:pr-0">
              <h2 className={h2}>Por tipo</h2>
              {creation.byRecipe.length ? (
                <ul className="mt-2 divide-y divide-[var(--line)] text-sm">
                  {creation.byRecipe.map((row) => (
                    <li key={row.recipe} className="flex justify-between gap-3 py-2.5"><span className="truncate">{RECIPE_LABEL[row.recipe] ?? row.recipe}</span><span className="tabular-nums">{row.count}</span></li>
                  ))}
                </ul>
              ) : <p className={cx("mt-3 text-sm", muted)}>Nenhum desafio na janela.</p>}
            </section>
            <section className="py-5 md:px-6 md:first:pl-0 md:last:pr-0">
              <h2 className={h2}>Primeiro registro</h2>
              <p className="mt-3 text-4xl font-light tabular-nums tracking-[-0.04em]">
                {creation.firstRecord.withFirstRecord}
                <span className={cx("ml-2 text-[15px] tracking-normal", muted)}>de {creation.firstRecord.challengesCreated} novos</span>
              </p>
              <p className={cx("mt-1 text-xs", muted)}>já receberam o primeiro registro</p>
              <p className="mt-5 text-4xl font-light tabular-nums tracking-[-0.04em]">{hours === null ? "—" : `${hours} h`}</p>
              <p className={cx("mt-1 text-xs", muted)}>mediana entre criar e registrar</p>
            </section>
            <section className="py-5 md:px-6 md:first:pl-0 md:last:pr-0">
              <h2 className={h2}>Personalização</h2>
              <ul className="mt-2 divide-y divide-[var(--line)] text-sm">
                {[
                  ["Bibliotecas criadas", creation.customization.librariesCreated],
                  ["Respostas compartilhadas", creation.customization.sharedResponseTypesCreated],
                  ["Itens com agenda", creation.customization.itemsScheduled],
                  ["Indicadores salvos", creation.customization.externalRecommendersSaved],
                ].map(([label, value]) => (
                  <li key={label} className="flex justify-between gap-3 py-2.5"><span>{label}</span><span className="tabular-nums">{value}</span></li>
                ))}
              </ul>
            </section>
          </div>
          <p className={cx("text-xs leading-5", muted)}>
            Só ações que o servidor confirmou. Tentativas abandonadas não aparecem: número baixo é menos ações concluídas, não necessariamente menos tentativas.
          </p>
        </div>
      )}
    </>
  );
}

function SystemSection() {
  const { data, error } = useLoad<SystemInfo>("/api/admin/system");
  const share = data ? Math.min(100, (data.databaseBytes / DATABASE_BUDGET_BYTES) * 100) : 0;
  const box = "rounded-[20px] border border-[var(--line)]";
  return (
    <>
      <SectionHeading title="Sistema" />
      <StatusMessage error={error} />
      {!data ? <Loading /> : (
        <div className="space-y-5">
          <section className={cx(box, "p-5 sm:p-6")}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className={h2}>Banco de dados</h2>
              <span className="text-sm tabular-nums">{formatBytes(data.databaseBytes)} <span className={muted}>de {formatBytes(DATABASE_BUDGET_BYTES)}</span></span>
            </div>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--wash)]">
              <div className="h-full rounded-full bg-[var(--main)]" style={{ width: `${Math.max(1, share)}%` }} />
            </div>
            <p className={cx("mt-3 text-xs leading-5", muted)}>
              Maiores: {data.tables.slice(0, 5).map((table) => `${table.name} ${formatBytes(table.bytes)}`).join(" · ")}
            </p>
          </section>

          <DeletionBars rows={data.deletionsByKind} />
        </div>
      )}
    </>
  );
}

/**
 * What has been deleted for good, by kind: one bar per kind on a shared baseline, largest first, the name and
 * the count beside it (bars compare more exactly than pie slices, and the counts are printed, so no hover).
 * Only counts: never what was deleted, nor who.
 */
function DeletionBars({ rows }: { rows: Array<{ kind: string; count: number }> }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const largest = Math.max(1, ...rows.map((row) => row.count));
  return (
    <section className="rounded-[20px] border border-[var(--line)] p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={h2}>Exclusões permanentes</h2>
        <span className={cx("text-sm tabular-nums", muted)}>{total} desde o início</span>
      </div>
      {rows.length ? (
        <ul className="mt-4 space-y-3">
          {rows.map((row) => (
            <li key={row.kind} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[12rem_minmax(0,1fr)_3rem]">
              <span className="truncate">{DELETION_KIND[row.kind] ?? row.kind}</span>
              <span className="col-span-2 row-start-2 h-2.5 overflow-hidden rounded-r-[4px] sm:col-span-1 sm:row-start-auto" aria-hidden="true">
                <span className="block h-full rounded-r-[4px] bg-[var(--main)]" style={{ width: `${Math.max(2, (row.count / largest) * 100)}%` }} />
              </span>
              <span className="col-start-2 row-start-1 text-right tabular-nums sm:col-start-auto sm:row-start-auto">{row.count}</span>
            </li>
          ))}
        </ul>
      ) : <p className={cx("mt-3 text-sm", muted)}>Nada apagado de vez.</p>}
    </section>
  );
}
