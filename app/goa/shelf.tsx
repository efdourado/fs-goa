"use client";

import { StateButton } from "./state-button";

import { type ReactNode, useCallback, useEffect, useState } from "react";

import { cx } from "./ui";

/** How wide one card is on a sideways shelf: small on a phone so the next one peeks in, a fixed 19rem from `sm:` up. */
export const shelfCardWidth = "w-[60vw] max-w-[15rem] shrink-0 snap-start sm:w-[19rem] sm:max-w-[19rem]";

/**
 * One horizontal "shelf" on the homepage — a heading with a count and a
 * sideways-scrolling rail of cards. Used for every dashboard section so the
 * whole page reads the same way (Spotify-style) on desktop and phone.
 */
/** How many px from an edge a rail's fade takes to come in fully. */
const FADE_RAMP = 48;

/** The sideways rail's behaviour: a fade at each edge that only shows while there is more to scroll to that way, and the arrows' nudge. */
export function useShelfRail() {
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  const [canScroll, setCanScroll] = useState(false);
  // Whether there is anything to scroll to on each side, for the arrows (the fades ramp; these are yes or no).
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);
  // How strong each edge's fade is, 0 to 1: it follows the scroll, full once there is FADE_RAMP px more that way.
  const [showFade, setShowFade] = useState(0);
  const [showStartFade, setShowStartFade] = useState(0);

  const measure = useCallback(() => {
    const overflow = rail ? rail.scrollWidth - rail.clientWidth : 0;
    setCanScroll(overflow > 4);
    const left = overflow > 4 ? (rail?.scrollLeft ?? 0) : 0;
    const ramp = (distance: number) => Math.min(1, Math.max(0, distance / FADE_RAMP));
    setShowFade(overflow > 4 ? ramp(overflow - left) : 0);
    setShowStartFade(ramp(left));
    setCanBack(left > 4);
    setCanForward(overflow > 4 && overflow - left > 4);
  }, [rail]);

  // Re-check after every render (children can change) and whenever the rail's size changes — which also
  // catches a rail mounted while hidden (a pager's inactive page) and only laid out once it is shown.
  useEffect(() => {
    const timer = window.setTimeout(measure, 0);
    return () => window.clearTimeout(timer);
  });
  useEffect(() => {
    if (!rail) return;
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [rail, measure]);

  function nudge(direction: -1 | 1) {
    if (!rail) return;
    rail.scrollBy({ left: direction * Math.max(280, rail.clientWidth * 0.8), behavior: "smooth" });
  }

  return { railRef: setRail, canScroll, canBack, canForward, showFade, showStartFade, onScroll: measure, nudge };
}

/**
 * The two round arrows that scroll a rail; hidden on phones, where a finger does it, and when everything already
 * fits. An arrow with nothing more its way is dimmed and does nothing.
 */
export function RailArrows({ nudge, canScroll, canBack, canForward }: Pick<ReturnType<typeof useShelfRail>, "nudge" | "canScroll" | "canBack" | "canForward">) {
  if (!canScroll) return null;
  const button = "grid h-8 w-8 cursor-pointer place-items-center rounded-full border border-[var(--line)] bg-[var(--paper)] text-[var(--muted)] transition hover:border-[var(--line-hover)] hover:text-[var(--ink)] disabled:cursor-default disabled:opacity-60 disabled:hover:border-[var(--line)] disabled:hover:text-[var(--muted)]";
  return (
    <div className="hidden gap-1.5 sm:flex">
      <StateButton type="button" aria-hidden="true" tabIndex={-1} disabled={!canBack} onClick={() => nudge(-1)} className={button}>
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M10 3.5 5.5 8 10 12.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </StateButton>
      <StateButton type="button" aria-hidden="true" tabIndex={-1} disabled={!canForward} onClick={() => nudge(1)} className={button}>
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </StateButton>
    </div>
  );
}

/** A small dashed "+ new…" pill that sits in a shelf header, not in the rail. */
/** The small dashed pill beside a shelf's title that starts something new there: "+ Challenge", "+ Chat", "+ Group". */
export function ShelfAddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <StateButton
      type="button"
      onClick={onClick}
      className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-[var(--line)] px-3 text-xs text-[var(--muted)] transition hover:border-[var(--muted)] hover:text-[var(--ink-strong)]"
    >
      <span aria-hidden="true" className="text-sm leading-none">+</span>
      {label}
    </StateButton>
  );
}

/** A rail of cards with a fade at each edge that has more behind it; takes what `useShelfRail` returns, spread. */
export function Rail({ railRef, showFade, showStartFade, onScroll, className, children }: Pick<ReturnType<typeof useShelfRail>, "railRef" | "showFade" | "showStartFade" | "onScroll"> & { className?: string; children: ReactNode }) {
  return (
    <div className="relative">
      <div
        ref={railRef}
        onScroll={onScroll}
        className={cx(
          "flex gap-4 overflow-x-auto overflow-y-visible pb-3 pt-1",
          "snap-x snap-proximity [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          className,
        )}
      >
        {children}
      </div>
      <div className={cx(
        "pointer-events-none absolute inset-y-0 left-0 hidden w-14 bg-gradient-to-l from-transparent to-[var(--canvas)] sm:block",
      )} style={{ opacity: showStartFade }} />
      <div className={cx(
        "pointer-events-none absolute inset-y-0 right-0 hidden w-14 bg-gradient-to-r from-transparent to-[var(--canvas)] sm:block",
      )} style={{ opacity: showFade }} />
    </div>
  );
}

export function Shelf({
  title,
  count,
  actions,
  children,
}: {
  title: string;
  count?: number;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { railRef, canScroll, canBack, canForward, showFade, showStartFade, onScroll, nudge } = useShelfRail();

  return (
    <section className="mt-8 first:mt-0">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-2 pr-1">
        <div className="flex shrink-0 items-baseline gap-2.5">
          <span className="whitespace-nowrap text-lg font-medium tracking-[-0.03em] sm:text-xl">{title}</span>
          {count != null ? <span className="text-xs font-medium text-[var(--muted)]">{count}</span> : null}
        </div>
        <div className="flex items-center gap-2">
          {actions}
          <RailArrows nudge={nudge} canScroll={canScroll} canBack={canBack} canForward={canForward} />
        </div>
      </div>
      <Rail railRef={railRef} showFade={showFade} showStartFade={showStartFade} onScroll={onScroll}>{children}</Rail>
    </section>
  );
}
