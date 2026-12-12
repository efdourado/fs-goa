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
import { BackButton, Button, CopyCheckIcon, cx, FaceEmptyState, Select, StatusMessage } from "../ui";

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
  adminActions: Array<{ id: string; action: string; createdAt: string; actor: string | null; target: string | null }>;
  deletions: Array<{ id: string; action: string; entityKind: string; createdAt: string; actor: string | null }>;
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

const panel = "rounded-[20px] border border-[var(--line)] bg-[var(--paper)]";
const muted = "text-[var(--muted)]";
const h2 = "text-[17px] font-medium tracking-tight";
/** The one filter drop-down under a section title (People, Feedback): a pill as tall as the search box. */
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

const filterSelect = "h-9 w-48";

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
  active: { label: "Ativa", tone: "border-[1.5px] border-[var(--main)]" },
  idle: { label: "Parada há mais de 30 dias", tone: "border-[1.5px] border-[var(--muted)]" },
  disabled: { label: "Desativada pela administração", tone: "border-[1.5px] border-[var(--danger)]" },
  deactivated: { label: "Pausada pela própria pessoa", tone: "border-[1.5px] border-[var(--control-line)]" },
  deleted: { label: "Excluída", tone: "border-[1.5px] border-[var(--line)]" },
};

function StateDot({ state }: { state: PersonState }) {
  const dot = STATE_DOT[state];
  return (
    <span className="inline-flex h-5 w-5 items-center justify-center" title={dot.label}>
      <span aria-hidden="true" className={cx("h-2.5 w-2.5 rounded-full", dot.tone)} />
      <span className="sr-only">{dot.label}</span>
    </span>
  );
/**
 * Impact chips are loud on purpose: a solid colour with white text, the same in light and dark (the dark theme's
 * own red and amber are pale, and white would vanish on them), so "Bloqueou" jumps out of a long list.
 */
}

const IMPACT: Record<string, { label: string; tone: string; order: number }> = {
  blocked: { label: "Bloqueou", tone: "bg-[#a13c37] text-white", order: 0 },
  effort: { label: "Deu trabalho", tone: "bg-[#805618] text-white", order: 1 },
  minor: { label: "Incômodo pequeno", tone: "bg-[#53655d] text-white", order: 2 },
  idea: { label: "Ideia", tone: "bg-[#20735e] text-white", order: 3 },
};

const ACTION_LABEL: Record<string, string> = {
  "password_link.created": "Gerou link de nova senha",
  "password_link.cancelled": "Cancelou o link de nova senha",
  "password_link.used": "Usou o link e trocou a senha",
  "account.disabled": "Desativou a conta",
  "account.enabled": "Reativou a conta",
  "admin.granted": "Deu acesso de administração",
  "admin.revoked": "Tirou o acesso de administração",
  "sessions.revoked": "Encerrou as sessões",
};

const DELETION_KIND: Record<string, string> = {
  account: "Conta excluída pela própria pessoa",
  group: "Grupo",
  challenge: "Desafio",
  entry: "Registro",
  catalog_item: "Item de biblioteca",
  catalog_attribute_def: "Propriedade de biblioteca",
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
                      className="grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-3 text-left transition hover:bg-[var(--hover)] sm:grid-cols-[auto_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:px-5"
                    >
                      <StateDot state={personState(person)} />
                      <span className="min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm">{person.name}</span>
                          {person.platformAdmin ? <Chip tone="bg-[var(--wash)] text-[var(--muted)]">admin</Chip> : null}
                        </span>
                        <span className={cx("block truncate text-xs", muted)}>@{person.username}</span>
                      </span>
                      <span className={cx("hidden text-sm sm:block", muted)}>{signInLabel(person)}</span>
                      <span className={cx("hidden text-sm sm:block", muted)}>{formatWhen(person.lastSeenAt)}</span>
                      <span className="justify-self-end">
                        {person.resetLinkExpiresAt ? <Chip tone="border border-[var(--line)] text-[var(--ink)]">link aberto</Chip> : null}
                      </span>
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
        <Dialog title={current.name} onClose={() => setSelected(null)}>
          <PersonPanel key={current.id} person={current} viewerId={viewerId} csrfToken={csrfToken} onChanged={() => { reload(); onChanged(); }} />
        </Dialog>
      ) : null}
    </>
  );
}

type PendingAction = { title: string; body: string; confirmLabel: string; danger?: boolean; run: () => Promise<unknown> };

function PersonPanel({ person, viewerId, csrfToken, onChanged }: {
  person: Person; viewerId: string; csrfToken: string; onChanged: () => void;
}) {
  const f = useGoaFormat();
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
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
    setLink({ url: `${window.location.origin}${created.path}`, expiresAt: created.expiresAt });
    setCopied(false);
  });
  const cancelLink = () => act(async () => {
    await post("/api/admin/users/reset-link/cancel", { userId: person.id });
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
      <div className="flex items-start gap-2">
        <StateDot state={state} />
        <p className="min-w-0 text-sm">
          <span className="break-all">@{person.username}{person.email ? ` · ${person.email}` : " · sem e-mail"}</span>
          <span className={cx("block text-xs", muted)}>{STATE_DOT[state].label}</span>
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div><dt className={cx("text-xs", muted)}>Conta criada</dt><dd className="mt-0.5">{formatDate(person.createdAt)}</dd></div>
        <div><dt className={cx("text-xs", muted)}>Entra com</dt><dd className="mt-0.5">{signInLabel(person)}</dd></div>
        <div><dt className={cx("text-xs", muted)}>Última vez</dt><dd className="mt-0.5">{formatWhen(person.lastSeenAt)}</dd></div>
        <div><dt className={cx("text-xs", muted)}>Sessões abertas</dt><dd className="mt-0.5 tabular-nums">{person.activeSessions}</dd></div>
        <div><dt className={cx("text-xs", muted)}>Grupos</dt><dd className="mt-0.5 tabular-nums">{person.groupsMember}</dd></div>
        <div><dt className={cx("text-xs", muted)}>Grupos que criou</dt><dd className="mt-0.5 tabular-nums">{person.groupsOwned}</dd></div>
      </dl>

      {isSelf ? (
        <p className={cx("text-sm", muted)}>É a sua conta. Senha e sessões ficam em Você › Conta.</p>
      ) : (
        <>
          <div className="space-y-2.5">
            <h3 className={cx("text-xs", muted)}>Senha</h3>
            {link ? (
              <div className="space-y-3 rounded-2xl border border-[var(--main-line)] bg-[var(--main-soft)] p-4">
                <div className="flex items-center gap-2 rounded-full border border-[var(--main-line)] bg-[var(--paper)] py-1 pl-1 pr-3">
                  <StateButton
                    type="button"
                    onClick={copyLink}
                    aria-label={copied ? "Copiado" : "Copiar link"}
                    title={copied ? "Copiado" : "Copiar link"}
                    className="grid h-8 w-8 flex-none cursor-pointer place-items-center rounded-full text-[var(--ink)] transition hover:bg-[var(--wash)]"
                  >
                    <CopyCheckIcon done={copied} className="h-[18px] w-[18px]" />
                  </StateButton>
                  <input readOnly value={link.url} aria-label="Link de nova senha" onFocus={(event) => event.currentTarget.select()} className="min-w-0 flex-1 bg-transparent font-mono text-[12px] outline-none" />
                </div>
                <p className="text-xs leading-5 text-[var(--main-strong)]">
                  Vale até {new Date(link.expiresAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}, uma vez só. Mande por mensagem: a pessoa escolhe a senha e sai de todos os aparelhos.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={copyLink} disabled={busy}>{copied ? "Copiado" : "Copiar link"}</Button>
                  <Button variant="ghost" onClick={cancelLink} disabled={busy}>Cancelar link</Button>
                </div>
              </div>
            ) : canReset ? (
              <>
                {openLinkUntil ? (
                  <p className="text-sm">Há um link aberto até {new Date(openLinkUntil).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}. Gerar outro cancela esse.</p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button onClick={makeLink} disabled={busy}>{openLinkUntil ? "Gerar outro link" : "Gerar link de nova senha"}</Button>
                  {openLinkUntil ? <Button variant="ghost" onClick={cancelLink} disabled={busy}>Cancelar link</Button> : null}
                </div>
                <p className={cx("text-xs leading-5", muted)}>
                  O link vale 1 hora e uma única vez. A pessoa escolhe a senha; você não vê nem define. Fica registrado em Sistema.
                </p>
              </>
            ) : (
              <p className={cx("text-sm", muted)}>
                {person.platformAdmin ? "Contas de administração trocam a senha pela própria conta." : "Reative a conta para gerar um link."}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <h3 className={cx("text-xs", muted)}>Conta</h3>
            <div className="flex flex-col gap-2">
              <Button
                variant="secondary"
                className="justify-start"
                disabled={busy || !person.activeSessions}
                onClick={() => setPending({
                  title: "Encerrar as sessões?",
                  body: `${person.name} sai de todos os aparelhos e precisa entrar de novo.`,
                  confirmLabel: "Encerrar sessões",
                  run: () => post("/api/admin/users/revoke-sessions", { userId: person.id }),
                })}
              >
                Encerrar sessões{person.activeSessions ? ` (${person.activeSessions})` : ""}
              </Button>
              <Button
                variant="secondary"
                className="justify-start"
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
              </Button>
              {person.platformAdmin ? null : person.disabledAt ? (
                <Button variant="secondary" className="justify-start" disabled={busy} onClick={() => act(() => post("/api/admin/users/disable", { userId: person.id, disabled: false }))}>
                  Reativar conta
                </Button>
              ) : (
                <Button
                  variant="danger"
                  className="justify-start"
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
                </Button>
              )}
            </div>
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
      {data ? <Pager page={data.page} pages={data.pages} onPage={setPage} /> : null}
      {opened ? (
        <Dialog title={opened.username ? `@${opened.username}` : "Sem conta"} onClose={() => setOpened(null)}>
          <FeedbackReading item={opened} />
        </Dialog>
      ) : null}
        </section>
      )}
    </>
  );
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
          <div className="grid gap-5 md:grid-cols-3">
            <section className={cx(panel, "p-5 sm:p-6")}>
              <h2 className={h2}>Por tipo</h2>
              {creation.byRecipe.length ? (
                <ul className="mt-2 divide-y divide-[var(--line)] text-sm">
                  {creation.byRecipe.map((row) => (
                    <li key={row.recipe} className="flex justify-between gap-3 py-2.5"><span className="truncate">{RECIPE_LABEL[row.recipe] ?? row.recipe}</span><span className="tabular-nums">{row.count}</span></li>
                  ))}
                </ul>
              ) : <p className={cx("mt-3 text-sm", muted)}>Nenhum desafio na janela.</p>}
            </section>
            <section className={cx(panel, "p-5 sm:p-6")}>
              <h2 className={h2}>Primeiro registro</h2>
              <p className="mt-3 text-4xl font-light tabular-nums tracking-[-0.04em]">
                {creation.firstRecord.withFirstRecord}
                <span className={cx("ml-2 text-[15px] tracking-normal", muted)}>de {creation.firstRecord.challengesCreated} novos</span>
              </p>
              <p className={cx("mt-1 text-xs", muted)}>já receberam o primeiro registro</p>
              <p className="mt-5 text-4xl font-light tabular-nums tracking-[-0.04em]">{hours === null ? "—" : `${hours} h`}</p>
              <p className={cx("mt-1 text-xs", muted)}>mediana entre criar e registrar</p>
            </section>
            <section className={cx(panel, "p-5 sm:p-6")}>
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
  return (
    <>
      <SectionHeading title="Sistema" description="Espaço no banco e o que a administração fez com as contas" />
      <StatusMessage error={error} />
      {!data ? <Loading /> : (
        <div className="space-y-5">
          <section className={cx(panel, "p-5 sm:p-6")}>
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

          <section className={cx(panel, "overflow-hidden")}>
            <div className="px-5 pb-2 pt-5 sm:px-6">
              <h2 className={h2}>Ações da administração</h2>
              <p className={cx("mt-0.5 text-sm", muted)}>Tudo o que um admin faz com a conta de alguém fica aqui, e o painel não apaga.</p>
            </div>
            {data.adminActions.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className={cx("text-left text-xs", muted)}>
                      <th scope="col" className="px-5 py-2.5 font-normal sm:px-6">Quando</th>
                      <th scope="col" className="px-3 py-2.5 font-normal">Quem</th>
                      <th scope="col" className="px-3 py-2.5 font-normal">O quê</th>
                      <th scope="col" className="px-5 py-2.5 font-normal sm:px-6">Conta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
                    {data.adminActions.map((row) => (
                      <tr key={row.id}>
                        <td className={cx("whitespace-nowrap px-5 py-3 tabular-nums sm:px-6", muted)}>{formatDateTime(row.createdAt)}</td>
                        <td className="px-3 py-3">{row.actor ? `@${row.actor}` : "conta apagada"}</td>
                        <td className="px-3 py-3">{ACTION_LABEL[row.action] ?? row.action}</td>
                        <td className="px-5 py-3 sm:px-6">{row.target ? `@${row.target}` : <span className={muted}>conta apagada</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className={cx("px-5 pb-5 text-sm sm:px-6", muted)}>Nenhuma ação ainda.</p>}
          </section>

          <section className={cx(panel, "overflow-hidden")}>
            <div className="px-5 pb-2 pt-5 sm:px-6">
              <h2 className={h2}>Exclusões permanentes</h2>
              <p className={cx("mt-0.5 text-sm", muted)}>O que foi apagado de vez, sem dizer o quê: só o tipo e quando.</p>
            </div>
            {data.deletions.length ? (
              <ul className="divide-y divide-[var(--line)] border-t border-[var(--line)] text-sm">
                {data.deletions.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-5 py-3 sm:px-6">
                    <span className={cx("w-28 flex-none tabular-nums", muted)}>{formatDateTime(row.createdAt)}</span>
                    <span>{DELETION_KIND[row.entityKind] ?? row.entityKind}</span>
                    {row.actor ? <span className={cx("ml-auto text-xs", muted)}>@{row.actor}</span> : null}
                  </li>
                ))}
              </ul>
            ) : <p className={cx("px-5 pb-5 text-sm sm:px-6", muted)}>Nada apagado de vez.</p>}
          </section>
        </div>
      )}
    </>
  );
}
