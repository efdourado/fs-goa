"use client";

import { StateButton } from "./state-button";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { API_PATHS, apiRequest } from "./api";
import { useGoaFormat } from "./format";
import type { Id, TemplateSummary } from "./types";
import { ChallengeStatusBadge, EmptyState, StatusMessage } from "./ui";
import { isLivingList } from "./utils";

type HeadingLevel = "h2" | "h3";

/** Every template is the same card, drawn like Home's challenge cards: the status dot on the edge, then its numbers under a hairline. */
function TemplateCard({ template, onOpen, heading: Heading }: { template: TemplateSummary; onOpen: (id: Id) => void; heading: HeadingLevel }) {
  const t = useTranslations("templates");
  const stats = [
    template.participantCount ? t("cardPeople", { count: template.participantCount }) : null,
    template.ruleCount ? t("cardRules", { count: template.ruleCount }) : null,
    template.fieldCount ? t("cardFields", { count: template.fieldCount }) : null,
    template.itemCount ? t("cardItems", { count: template.itemCount }) : null,
    template.metricCount ? t("cardMetrics", { count: template.metricCount }) : null,
    // A number never leaves its word at the end of a line.
  ].flatMap((stat) => stat ? [stat.replaceAll(" ", "\u00a0")] : []).join(" · ");

  return (
    <article className="relative flex flex-col overflow-hidden rounded-[20px] border border-[var(--line)] bg-[var(--paper)] shadow-[var(--elevate-1)] transition hover:-translate-y-0.5 hover:border-[var(--line-hover)] has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-[var(--main)]/25">
      <div className="flex flex-1 flex-col p-3.5 sm:p-5">
        <Heading className="flex items-center text-base font-light leading-tight tracking-[-0.03em] sm:text-2xl sm:tracking-[-0.04em]">
          <span className="relative w-0 self-stretch">
            <span className="absolute top-1/2 -left-3.5 flex -translate-x-1/2 -translate-y-1/2 sm:-left-5">
              {isLivingList(template) && template.status !== "draft"
                ? <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--status-open)]" />
                : <ChallengeStatusBadge status={template.status} startsOn={template.startsOn} submissionMode={template.submissionMode} />}
            </span>
          </span>
          <StateButton type="button" title={template.title} className="block min-w-0 flex-1 cursor-pointer truncate text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none" onClick={() => onOpen(template.id)}>{template.title}</StateButton>
        </Heading>
        {template.summary ? <p className="mt-1.5 hidden text-sm leading-6 text-[var(--muted)] sm:line-clamp-2">{template.summary}</p> : null}
        {stats ? (
          <div className="mt-auto pt-3 sm:pt-5">
            <p className="border-t border-[var(--line)] pt-3 text-[11px] leading-[1.5] text-[var(--muted)] sm:pt-4 sm:text-xs">{stats}</p>
          </div>
        ) : null}
      </div>
    </article>
  );
}

/** The published gallery's loading, error and empty states, shared by its full page and the new-account Home. */
export function PublishedTemplates({ onOpen, onEmpty, heading = "h2" }: { onOpen: (id: Id) => void; onEmpty?: () => void; heading?: HeadingLevel }) {
  const t = useTranslations("templates");
  const f = useGoaFormat();
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ templates: TemplateSummary[] }>(API_PATHS.templates, { signal: controller.signal })
      .then((response) => {
        setTemplates(response.templates);
        if (!response.templates.length) onEmpty?.();
      })
      .catch((cause: unknown) => {
        if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(f.error(cause));
      });
    return () => controller.abort();
    // Fetch once for this mounted gallery; callback/formatter identity must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div className="mt-2"><StatusMessage error={error} /></div>
      {templates === null ? (
        <p className="mt-6 text-sm text-[var(--muted)]" role="status">{t("loading")}</p>
      ) : templates.length === 0 ? (
        <EmptyState title={t("emptyTitle")} />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {templates.map((template) => <TemplateCard key={template.id} template={template} onOpen={onOpen} heading={heading} />)}
        </div>
      )}
    </>
  );
}

/** The ready-made templates shown only below Home's truly empty state. */
export function ReadyMadeTemplatesSection({ onOpen }: { onOpen: (id: Id) => void }) {
  const t = useTranslations("templates");
  return (
    <section className="mt-12 border-t border-[var(--line)] pt-8 sm:mt-16 sm:pt-10" aria-labelledby="ready-made-templates-title">
      <h2 id="ready-made-templates-title" className="mb-6 text-2xl font-light tracking-[-0.04em] sm:text-3xl">{t("title")}</h2>
      <PublishedTemplates onOpen={onOpen} heading="h3" />
    </section>
  );
}
