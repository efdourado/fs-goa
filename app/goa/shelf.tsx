"use client";

import { StateButton } from "./state-button";

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useState } from "react";

import { cx } from "./ui";

/** How wide one card is on a sideways shelf: small on a phone so the next one peeks in, a fixed 19rem from `sm:` up. */
export const shelfCardWidth = "w-[60vw] max-w-[15rem] shrink-0 snap-start sm:w-[19rem] sm:max-w-[19rem]";

/**
 * One horizontal "shelf" on the homepage — a heading with a count and a
 * sideways-scrolling rail of cards. Used for every dashboard section so the
 * whole page reads the same way (Spotify-style) on desktop and phone.
 */
/**
 * Stretches a rail out to the screen's edges while its cards keep lining up with the page: the strip's negative
 * margins reach each edge and the same distance comes back as padding (and snap padding). So the first card starts at
 * the page's margin, the last one stops at the same margin on the right, and in between cards run under the edges.
 * Measured against the rail's wrapper (which keeps the page's width) and the viewport without its scrollbar.
 */
function bleedToScreen(rail: HTMLDivElement) {
  const frame = rail.parentElement?.getBoundingClientRect();
  if (!frame) return;
  const left = Math.max(0, Math.round(frame.left));
  const right = Math.max(0, Math.round(document.documentElement.clientWidth - frame.right));
  // The edge shades sit in the wrapper, so they get the same reach (always set: a kept rail may already have its padding).
  rail.parentElement?.style.setProperty("--bleed-left", `${left}px`);
  rail.parentElement?.style.setProperty("--bleed-right", `${right}px`);
  const style = rail.style;
  if (style.paddingLeft === `${left}px` && style.paddingRight === `${right}px`) return;
  style.marginLeft = `${-left}px`;
  style.marginRight = `${-right}px`;
  style.paddingLeft = `${left}px`;
  style.paddingRight = `${right}px`;
  style.scrollPaddingLeft = `${left}px`;
  style.scrollPaddingRight = `${right}px`;
}

/** The sideways rail's behaviour: running out to the screen's edges, which arrow has somewhere to go, and the arrows' nudge. */
export function useShelfRail() {
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  const [canScroll, setCanScroll] = useState(false);
  // Whether there is anything to scroll to on each side, for the arrows.
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);

  const measure = useCallback(() => {
    if (rail) bleedToScreen(rail);
    const overflow = rail ? rail.scrollWidth - rail.clientWidth : 0;
    const left = overflow > 4 ? (rail?.scrollLeft ?? 0) : 0;
    setCanScroll(overflow > 4);
    setCanBack(left > 4);
    setCanForward(overflow > 4 && overflow - left > 4);
  }, [rail]);

  // Before the first paint, so the rail never shows at the page's width and then jumps out.
  useLayoutEffect(() => {
    if (rail) bleedToScreen(rail);
  }, [rail]);
  // Re-check after every render (children can change) and whenever the rail's size changes — which also
  // catches a rail mounted while hidden (a pager's inactive page) and only laid out once it is shown. The window's
  // own resize matters too: past a centred page's max width the rail keeps its size while its edges move.
  useEffect(() => {
    const timer = window.setTimeout(measure, 0);
    return () => window.clearTimeout(timer);
  });
  useEffect(() => {
    if (!rail) return;
    window.addEventListener("resize", measure);
    if (typeof ResizeObserver === "undefined") return () => window.removeEventListener("resize", measure);
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [rail, measure]);

  function nudge(direction: -1 | 1) {
    if (!rail) return;
    rail.scrollBy({ left: direction * Math.max(280, rail.clientWidth * 0.8), behavior: "smooth" });
  }

  return { railRef: setRail, canScroll, canBack, canForward, onScroll: measure, nudge };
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

/** The barely-there shade at a screen edge that has cards behind it. */
const edgeShade = "pointer-events-none absolute inset-y-0 w-8 sm:w-20 transition-opacity duration-300";

/**
 * A rail of cards that runs out to the screen's edges, with a faint shade at each edge that has more behind it;
 * takes what `useShelfRail` returns, spread.
 */
export function Rail({ railRef, onScroll, canBack, canForward, className, children }: Pick<ReturnType<typeof useShelfRail>, "railRef" | "onScroll" | "canBack" | "canForward"> & { className?: string; children: ReactNode }) {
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
      <div aria-hidden="true" className={cx(edgeShade, canBack ? "opacity-100" : "opacity-0")} style={{ left: "calc(-1 * var(--bleed-left, 0px))", background: "linear-gradient(to right, var(--rail-edge), transparent)" }} />
      <div aria-hidden="true" className={cx(edgeShade, canForward ? "opacity-100" : "opacity-0")} style={{ right: "calc(-1 * var(--bleed-right, 0px))", background: "linear-gradient(to left, var(--rail-edge), transparent)" }} />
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
  const { railRef, canScroll, canBack, canForward, onScroll, nudge } = useShelfRail();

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
      <Rail railRef={railRef} onScroll={onScroll} canBack={canBack} canForward={canForward}>{children}</Rail>
    </section>
  );
}
