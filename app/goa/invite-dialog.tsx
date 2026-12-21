"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";

import { copyText } from "./clipboard";
import { Dialog } from "./dialog";
import { useGoaFormat } from "./format";
import type { Id } from "./types";
import { LinkPill, Select, StatusMessage } from "./ui";

export type CreateInvite = (payload: { expiresInDays: number; maxUses: number; challengeId?: Id; replacesInviteId?: string }) => Promise<{ id?: string; token?: string; url?: string }>;

/** A word of the line under the invite link that opens its select. */
const summaryPart = "max-w-[60vw] rounded-md text-[13px] text-[var(--muted)] underline-offset-4 transition hover:text-[var(--ink)] hover:underline focus-visible:text-[var(--ink)] focus-visible:underline aria-expanded:text-[var(--ink)]";

/**
 * An invite link and its settings. Held by the page, not by the window: closing and reopening shows the same link
 * instead of making another. `challengeId` is where the link leads to begin with (none: only the group).
 */
export function useInviteLink(onCreate: CreateInvite, challengeId: Id | "" = "") {
  const t = useTranslations("group");
  const f = useGoaFormat();
  const [url, setUrl] = useState("");
  // The link on screen, and whether it was copied (so may be out in the world already).
  const shown = useRef<{ id: string; copied: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [settings, setSettings] = useState({ destination: challengeId, days: "7", uses: "1" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // "New link" switches the shown link off; changing what it opens replaces it only while nobody could have it yet
  // (not copied), so a link already sent keeps working.
  async function create(next = settings, replace: "always" | "unsent" | "never" = "never") {
    setBusy(true);
    setError(null);
    const previous = shown.current;
    const replacesInviteId = previous && (replace === "always" || (replace === "unsent" && !previous.copied)) ? previous.id : undefined;
    try {
      const created = await onCreate({
        expiresInDays: Number(next.days),
        maxUses: Number(next.uses),
        challengeId: next.destination || undefined,
        ...(replacesInviteId ? { replacesInviteId } : {}),
      });
      shown.current = created.id ? { id: created.id, copied: false } : null;
      const token = created.token ?? "";
      setUrl(created.url ?? (token ? `${window.location.origin}/invites/${encodeURIComponent(token)}` : ""));
      setCopied(false);
    } catch (cause) {
      setError(f.error(cause));
    } finally {
      setBusy(false);
    }
  }

  return {
    url, settings, busy, error, copied, inputRef,
    /** The link is made the first time its window opens, then kept for this visit. */
    ensure() { if (!url && !busy) void create(); },
    renew() { void create(settings, "always"); },
    // Changing what the link opens makes a new one at once, so the words around the link always describe it.
    change(patch: Partial<typeof settings>) {
      const next = { ...settings, ...patch };
      setSettings(next);
      void create(next, "unsent");
    },
    async copy() {
      if (copyBusy) return;
      setCopyBusy(true);
      setError(null);
      try {
        await copyText(url, inputRef.current);
        if (shown.current) shown.current.copied = true;
        setCopied(true);
        // The check answers for a moment, then the icon is ready to copy again.
        window.setTimeout(() => setCopied(false), 1600);
      } catch (cause) {
        setError(f.error(cause));
      } finally {
        setCopyBusy(false);
      }
    },
    urlLabel: t("inviteUrlAria"),
  };
}

/**
 * The window that hands out an invite link: where it leads, the link, how long and how many times it works. A group
 * offers its running challenges as destinations; from inside a challenge the destination is that challenge.
 */
export function InviteDialog({ title, groupName, link, challenges, busy = false, onClose, children }: {
  title: string;
  groupName: string;
  link: ReturnType<typeof useInviteLink>;
  /** The destinations besides the group itself; left out when the link always leads to one challenge. */
  challenges?: Array<{ id: Id; title: string }>;
  busy?: boolean;
  onClose: () => void;
  /** Other ways to invite, under the link. */
  children?: ReactNode;
}) {
  const t = useTranslations("group");
  const { settings } = link;
  return (
    <Dialog title={title} onClose={onClose} busy={busy || link.busy}>
      {challenges?.length ? (
        <div className="mb-3">
          <p className="mb-1.5 pl-3 text-[13px] text-[var(--muted)]">{t("destinationLabel")}</p>
          <Select look="pill" className="w-full !min-h-[46px]" value={settings.destination} disabled={link.busy} ariaLabel={t("destinationLabel")} onChange={(destination) => link.change({ destination })}
            options={[
              { value: "", label: t("destinationGroup", { name: groupName }) },
              ...challenges.map((challenge) => ({ value: challenge.id, label: challenge.title, group: t("destinationChallenges") })),
            ]} />
        </div>
      ) : null}
      <LinkPill url={link.url || null} placeholder={link.busy ? t("generating") : undefined} copied={link.copied} busy={link.busy}
        onCopy={() => void link.copy()} onRenew={link.renew} inputRef={link.inputRef}
        copyLabel={t("copy")} copiedLabel={t("copied")} renewLabel={t("newLink")} urlLabel={link.urlLabel} />
      <div className="mt-2 flex min-w-0 flex-wrap items-center pl-3 text-[13px] text-[var(--muted)]">
        <Select look="bare" chevron={false} className={summaryPart} value={settings.days} disabled={link.busy} ariaLabel={t("expiresLabel")} onChange={(days) => link.change({ days })}
          options={["1", "7", "30"].map((days) => ({ value: days, label: t(`expires${days}` as "expires7") }))} />
        <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
        <Select look="bare" chevron={false} className={summaryPart} value={settings.uses} disabled={link.busy} ariaLabel={t("maxUsesLabel")} onChange={(uses) => link.change({ uses })}
          options={[1, 5, 10, 25, 100].map((count) => ({ value: String(count), label: t("usesOption", { count }) }))} />
        <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
        <span>{settings.destination ? t("opensChallenge") : t("opensGroup")}</span>
      </div>
      <StatusMessage error={link.error} />
      {children}
    </Dialog>
  );
}
