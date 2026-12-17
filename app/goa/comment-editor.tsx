"use client";

import { useLayoutEffect, useRef } from "react";

import { cx, inputClass } from "./ui";
import { commentLineKinds } from "./utils";

// The page's own hairline, not the stronger control border: a comment box shouldn't shout.
const boxClass = inputClass.replace("border-[var(--control-line)]", "border-[var(--line)]");

/**
 * The comment box where a `---` line turns into a rule as you write, and the caret drops to a fresh line under it (a
 * fourth dash lands there, not on the rule). The text is typed into a transparent textarea over a copy of it drawn
 * line by line, with the same font and padding, so the rule never moves a letter. The box grows with the text.
 */
export function CommentEditor({ id, value, maxLength, disabled, onChange }: {
  id: string;
  value: string;
  maxLength?: number;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const box = useRef<HTMLTextAreaElement | null>(null);
  // Where the caret goes once the value with the added line break is on screen.
  const caret = useRef<number | null>(null);
  const kinds = commentLineKinds(value);
  const lines = value.split("\n");

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
    if (caret.current !== null) {
      element.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [value]);

  function change(next: string, at: number) {
    const broken = breakAfterRule(value, next, at, maxLength);
    if (broken) caret.current = broken.caret;
    onChange(broken?.value ?? next);
  }

  return (
    <div className="relative">
      <div aria-hidden="true" className={cx(boxClass, "pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words border-transparent")}>
        {lines.map((line, index) => (
          <span
            key={index}
            className={cx(
              "block min-h-[1lh]",
              kinds[index] === "divider"
                ? "text-transparent [background:linear-gradient(transparent_calc(50%-0.5px),var(--line)_calc(50%-0.5px),var(--line)_calc(50%+0.5px),transparent_calc(50%+0.5px))]"
                : "text-[var(--ink)]",
            )}
          >
            {line || "​"}
          </span>
        ))}
      </div>
      <textarea
        ref={box}
        id={id}
        rows={3}
        className={cx(boxClass, "relative block resize-none overflow-hidden whitespace-pre-wrap break-words text-transparent caret-[var(--ink)] selection:bg-[var(--main-soft)] selection:text-transparent")}
        value={value}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(event) => change(event.target.value, event.target.selectionStart ?? event.target.value.length)}
      />
    </div>
  );
}

/**
 * The third dash of a line that is only dashes, just typed at its end: the rule is done, so a line break follows it
 * and the caret moves under it. Anything else (a paste, a dash mid-line, a quote still open) is left as typed.
 */
export function breakAfterRule(previous: string, next: string, at: number, maxLength?: number): { value: string; caret: number } | null {
  if (next.length !== previous.length + 1 || next[at - 1] !== "-") return null;
  const lineStart = next.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = next.indexOf("\n", at);
  if (lineEnd !== -1 && lineEnd !== at) return null;
  if (next.slice(lineStart, at).trim() !== "---") return null;
  if (commentLineKinds(next)[next.slice(0, lineStart).split("\n").length - 1] !== "divider") return null;
  const value = next[at] === "\n" ? next : `${next.slice(0, at)}\n${next.slice(at)}`;
  if (maxLength && value.length > maxLength) return null;
  return { value, caret: at + 1 };
}
