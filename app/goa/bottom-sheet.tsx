"use client";

import { StateButton } from "./state-button";

import { Dialog } from "./dialog";
import { CloseIcon, cx, InModal, modalIconButtonClass } from "./ui";
import { type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

/**
 * A panel that slides up from the bottom edge — the phone-friendly stand-in for
 * a header dropdown. Backdrop tap and Escape close it; focus moves inside on
 * open and returns to the opener on close. Rendered through a portal on
 * `document.body` so a `backdrop-filter` on the header (which would otherwise
 * become the containing block for `position: fixed`) can't trap or clip it.
 */
export function BottomSheet({
  title,
  onClose,
  children,
  tall = false,
  wide = false,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Nearly the whole screen on a phone — for work done inside it (logging a workout), not a short menu. */
  tall?: boolean;
  /** More room for forms with several side-by-side fields on desktop. */
  wide?: boolean;
  /** Actions pinned under the scrolling body (never scrolled past, nothing showing beneath them). */
  footer?: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // The latest onClose, without making the effect below run again: a caller's handler is often a new function on
  // every render, and re-running would pull focus back to the first button (closing a phone's keyboard mid-typing).
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);

  // On a phone it behaves like an iPhone sheet: it rises in, the handle (or the title row) drags it down, and a
  // drag past a quarter of its height, or a quick flick, sends it away; anything less springs back.
  const [dragY, setDragY] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ startY: number; startAt: number } | null>(null);
  const matches = (query: string) => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches);
  const phone = () => matches("(max-width: 639px)");
  const dismiss = () => {
    if (!phone() || matches("(prefers-reduced-motion: reduce)")) { close.current(); return; }
    setLeaving(true);
    window.setTimeout(() => close.current(), 220);
  };
  const onDragStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!phone() || (event.target as HTMLElement).closest("button")) return;
    drag.current = { startY: event.clientY, startAt: event.timeStamp };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onDragMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current) setDragY(Math.max(0, event.clientY - drag.current.startY));
  };
  const onDragEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const moved = Math.max(0, event.clientY - drag.current.startY);
    const speed = moved / Math.max(1, event.timeStamp - drag.current.startAt);
    drag.current = null;
    setDragging(false);
    const height = panelRef.current?.offsetHeight ?? 400;
    if (moved > height / 4 || speed > 0.6) dismiss();
    else setDragY(0);
  };

  const dismissRef = useRef(dismiss);
  useEffect(() => { dismissRef.current = dismiss; });

  // Once, on open: focus moves in, Escape closes, the page behind stops scrolling.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panelRef.current?.querySelector<HTMLElement>("button, [href], input, select, textarea")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismissRef.current();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, []);

  if (typeof document === "undefined") return null;

  // The backdrop closes on a tap that lands on itself; Escape is handled above,
  // so the keyboard path is covered.
  /* eslint-disable jsx-a11y/no-static-element-interactions */
  return createPortal(
    <div
      className={cx("goa-sheet-scrim fixed inset-0 z-[60] flex flex-col justify-end bg-[var(--scrim)] transition-opacity duration-200 sm:items-center sm:justify-center sm:p-6", leaving && "opacity-0")}
      onMouseDown={(event) => { if (event.target === event.currentTarget) dismiss(); }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={dragY || leaving ? { transform: `translateY(${leaving ? "100%" : `${dragY}px`})`, transition: dragging ? "none" : "transform .22s cubic-bezier(.32,.72,0,1)" } : undefined}
        className={cx(
          // The handle and title stay put; only the body below them scrolls.
          "goa-sheet flex flex-col overflow-hidden rounded-t-[26px] border-t border-[var(--line)] bg-[var(--paper)] shadow-[var(--elevate-2)]",
          // From `sm:` up it's a card in the middle of the screen rather than a panel from the edge.
          "sm:w-full sm:rounded-[26px] sm:border",
          wide ? "sm:max-w-4xl" : "sm:max-w-2xl",
          tall ? "max-h-[92dvh] min-h-[70dvh] sm:min-h-0" : "max-h-[85dvh]",
        )}
      >
        {/* A phone gets the drag handle; a computer the same header as every other modal, a line under the title. */}
        <div className="shrink-0 touch-none select-none px-5 pt-2 sm:touch-auto sm:border-b sm:border-[var(--line)] sm:px-6 sm:py-4" onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}>
        <div className="mx-auto mb-3 mt-1.5 h-1.5 w-10 rounded-full bg-[var(--wash-strong)] sm:hidden" aria-hidden="true" />
        <div className="mb-4 flex items-center justify-between sm:mb-0">
          <h2 id={titleId} className="text-lg font-medium tracking-[-0.02em]">{title}</h2>
          <StateButton
            type="button"
            onClick={dismiss}
            aria-label={title}
            className={cx("grid h-9 w-9 place-items-center", modalIconButtonClass)}
          >
            <CloseIcon className="size-5" />
          </StateButton>
        </div>
        </div>
        {/* Its own 2rem under the content plus the phone's home bar; a computer's modal pads 1.5rem all round. With a
            footer, the home bar is the footer's to clear. --modal-x is the side padding, for anything that runs edge to edge. */}
        <div className={cx(
          "min-h-0 flex-1 overflow-y-auto px-[var(--modal-x)] pb-[var(--modal-pad)] [--modal-x:1.25rem] sm:pt-6 sm:[--modal-gap:1.5rem] sm:[--modal-pad:1.5rem] sm:[--modal-x:1.5rem]",
          footer ? "[--modal-gap:1rem] [--modal-pad:1.5rem]" : "[--modal-gap:calc(1rem+env(safe-area-inset-bottom))] [--modal-pad:calc(2rem+env(safe-area-inset-bottom))]",
        )}>
          <InModal.Provider value>{children}</InModal.Provider>
        </div>
        {footer ? (
          <div className="shrink-0 border-t border-[var(--line)] bg-[var(--paper)] px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-4 sm:px-6 sm:pb-4">
            <InModal.Provider value>{footer}</InModal.Provider>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
  /* eslint-enable jsx-a11y/no-static-element-interactions */
}

const PHONE = "(max-width: 639px)";
function subscribePhone(onChange: () => void) {
  const query = typeof window !== "undefined" ? window.matchMedia?.(PHONE) : undefined;
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

/** Whether the screen is phone-sized right now (false on the server and where it can't be asked). */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribePhone, () => Boolean(window.matchMedia?.(PHONE).matches), () => false);
}

/** A phone gets the iPhone-style sheet from the bottom; a wider screen the site's usual centred modal. */
export function AdaptiveSheet({ title, onClose, busy = false, children }: { title: string; onClose: () => void; busy?: boolean; children: ReactNode }) {
  const phone = useIsPhone();
  return phone
    ? <BottomSheet title={title} onClose={() => { if (!busy) onClose(); }}>{children}</BottomSheet>
    : <Dialog title={title} onClose={onClose} busy={busy}>{children}</Dialog>;
}
