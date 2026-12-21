"use client";

import { useTranslations } from "next-intl";
import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { moveKey } from "./ordering";
import { StateButton } from "./state-button";
import { cx } from "./ui";

/** How close to the list's edge (px) a dragged row starts scrolling it, and how fast it goes at the very edge. */
const EDGE = 44;
const EDGE_SPEED = 14;

interface Drag { key: string; from: number; to: number; offset: number; height: number }

/**
 * A numbered list put in order by hand: hold a row (its grip, on a phone, so the rest still scrolls) and drop it where it
 * goes; the others step aside as it passes and the list scrolls when it reaches an edge. On a keyboard, the grip
 * moves its row with the up and down arrows. Escape puts a row being dragged back. Rows share one height.
 */
export function SortableList({ order, onChange, title, note, disabled = false, className }: {
  order: string[];
  onChange: (order: string[]) => void;
  title: (key: string) => string;
  /** A quiet word at the row's end (its stage). */
  note?: (key: string) => ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const t = useTranslations("organise");
  const listRef = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [said, setSaid] = useState("");
  // What the drag needs between events, outside of rendering.
  const held = useRef<{ pointerId: number; key: string; from: number; startY: number; startScroll: number; y: number; height: number; to: number } | null>(null);
  const frame = useRef(0);
  const refocus = useRef<string | null>(null);
  const digits = String(order.length).length;

  function place() {
    const list = listRef.current;
    const grip = held.current;
    if (!list || !grip) return;
    const offset = grip.y - grip.startY + (list.scrollTop - grip.startScroll);
    // Kept inside the list: neither above the first place nor below the last.
    const bounded = Math.max(-grip.from * grip.height, Math.min((order.length - 1 - grip.from) * grip.height, offset));
    grip.to = grip.from + Math.round(bounded / grip.height);
    setDrag({ key: grip.key, from: grip.from, to: grip.to, offset: bounded, height: grip.height });
  }

  /** Runs while a row is held, so a finger resting on the edge keeps the list moving. */
  function scrollAtEdge() {
    const list = listRef.current;
    const grip = held.current;
    if (!list || !grip) return;
    const box = list.getBoundingClientRect();
    const above = box.top + EDGE - grip.y;
    const below = grip.y - (box.bottom - EDGE);
    const push = above > 0 ? -Math.min(1, above / EDGE) : below > 0 ? Math.min(1, below / EDGE) : 0;
    if (push) {
      const before = list.scrollTop;
      list.scrollTop += push * EDGE_SPEED;
      if (list.scrollTop !== before) place();
    }
    frame.current = requestAnimationFrame(scrollAtEdge);
  }

  function release() {
    cancelAnimationFrame(frame.current);
    held.current = null;
    setDrag(null);
  }

  function onPointerDown(event: ReactPointerEvent<HTMLLIElement>, key: string, index: number) {
    if (disabled || held.current || event.button !== 0) return;
    // A finger on the row itself scrolls the list; only the grip picks the row up.
    if (event.pointerType !== "mouse" && !(event.target as Element).closest("[data-grip]")) return;
    const row = event.currentTarget;
    const { height } = row.getBoundingClientRect();
    row.setPointerCapture(event.pointerId);
    held.current = {
      pointerId: event.pointerId, key, from: index, to: index, y: event.clientY, startY: event.clientY,
      startScroll: listRef.current?.scrollTop ?? 0, height,
    };
    setDrag({ key, from: index, to: index, offset: 0, height });
    frame.current = requestAnimationFrame(scrollAtEdge);
  }
  function onPointerMove(event: ReactPointerEvent) {
    if (held.current?.pointerId !== event.pointerId) return;
    held.current.y = event.clientY;
    place();
  }
  function onPointerUp(event: ReactPointerEvent) {
    const grip = held.current;
    if (grip?.pointerId !== event.pointerId) return;
    release();
    if (grip.to !== grip.from) move(grip.key, grip.to);
  }

  function move(key: string, to: number) {
    onChange(moveKey(order, key, to));
    setSaid(t("moved", { title: title(key), position: to + 1, total: order.length }));
  }
  function onGripKey(event: ReactKeyboardEvent, key: string, index: number) {
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    const to = index + step;
    if (disabled || to < 0 || to >= order.length) return;
    refocus.current = key;
    move(key, to);
  }

  // A row moved with the arrows keeps the focus in its new place, and stays in sight.
  useEffect(() => {
    if (!refocus.current) return;
    const grip = listRef.current?.querySelector<HTMLElement>(`[data-grip="${CSS.escape(refocus.current)}"]`);
    refocus.current = null;
    grip?.focus({ preventScroll: true });
    grip?.closest("li")?.scrollIntoView?.({ block: "nearest" });
  }, [order]);

  // Escape while dragging lets go of the row, not of the window it's in.
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      release();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging]);
  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); }, []);

  function shift(index: number): number {
    if (!drag) return 0;
    if (index === drag.from) return drag.offset;
    if (index > drag.from && index <= drag.to) return -drag.height;
    if (index < drag.from && index >= drag.to) return drag.height;
    return 0;
  }
  /** The number each row will have once the held one is dropped. */
  function position(index: number): number {
    if (!drag) return index;
    if (index === drag.from) return drag.to;
    if (index > drag.from && index <= drag.to) return index - 1;
    if (index < drag.from && index >= drag.to) return index + 1;
    return index;
  }

  return (
    <>
      <ol ref={listRef} className={cx("relative overflow-y-auto overscroll-contain rounded-2xl border border-[var(--line)] [scrollbar-color:var(--control-line)_transparent] [scrollbar-width:thin]", dragging && "select-none", className)}>
        {order.map((key, index) => {
          const active = drag?.key === key;
          const y = shift(index);
          return (
            <li
              key={key}
              onPointerDown={(event) => onPointerDown(event, key, index)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={release}
              style={y ? { transform: `translateY(${y}px)` } : undefined}
              className={cx(
                "flex h-11 items-center gap-2 pl-3 pr-1 text-sm",
                index > 0 && "border-t border-[var(--line)]",
                !disabled && (active ? "cursor-grabbing" : "cursor-grab"),
                active ? "relative z-10 rounded-xl border-t-0 bg-[var(--wash)] shadow-[0_10px_24px_-10px_rgb(0_0_0/45%),0_0_0_1px_var(--control-line)]" : dragging && "transition-transform duration-200 ease-[cubic-bezier(0.22,0.61,0.36,1)] motion-reduce:transition-none",
              )}
            >
              <span className="w-6 flex-none text-right text-xs tabular-nums text-[var(--muted)]">{String(position(index) + 1).padStart(digits, "0")}</span>
              <span className="ml-1 min-w-0 flex-1 truncate">{title(key)}</span>
              {note?.(key) ? <span className="max-w-[35%] flex-none truncate text-xs text-[var(--muted)]">{note(key)}</span> : null}
              <StateButton
                type="button"
                data-grip={key}
                disabled={disabled}
                aria-label={t("move", { title: title(key) })}
                onKeyDown={(event) => onGripKey(event, key, index)}
                className="grid h-11 w-10 flex-none touch-none cursor-[inherit] place-items-center rounded-xl text-[var(--muted)] transition-colors hover:text-[var(--ink)] focus-visible:text-[var(--ink)] focus-visible:outline-2 focus-visible:-outline-offset-4"
              >
                <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor" aria-hidden="true">
                  {[4, 8, 12].flatMap((cy) => [5.5, 10.5].map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.15" />))}
                </svg>
              </StateButton>
            </li>
          );
        })}
      </ol>
      <p className="sr-only" aria-live="polite">{said}</p>
    </>
  );
}
