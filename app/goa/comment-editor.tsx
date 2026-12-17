"use client";

import { useLayoutEffect, useRef } from "react";

import { StateButton } from "./state-button";
import { cx, inputClass } from "./ui";

// The page's own hairline, not the stronger control border: a comment box shouldn't shout.
const boxClass = inputClass.replace("border-[var(--control-line)]", "border-[var(--line)]");

const chipClass = "inline-flex min-h-7 shrink-0 cursor-pointer items-center rounded-lg bg-[var(--wash)] px-2.5 text-[11px] font-medium text-[var(--muted)] disabled:cursor-not-allowed disabled:opacity-50";
import { commentLineKinds } from "./utils";

/**
 * The comment box that dresses itself while you write: a closed quote sits on the page tone, a `---` line turns into
 * a rule. The text is typed into a transparent textarea over a copy of it drawn line by line, with the same font and
 * padding, so the styling never moves a letter. The box grows with the text (no scrollbar to throw the copy off).
 */
export function CommentEditor({ id, value, maxLength, disabled, textareaRef, quoteLabel, dividerLabel, onChange, onQuote, onDivider }: {
  id: string;
  value: string;
  maxLength?: number;
  disabled?: boolean;
  /** Hands the textarea to the caller, which drops a quote or a divider at the cursor. */
  textareaRef?: (element: HTMLTextAreaElement | null) => void;
  quoteLabel: string;
  dividerLabel: string;
  onChange: (value: string) => void;
  onQuote: () => void;
  onDivider: () => void;
}) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const kinds = commentLineKinds(value);
  const lines = value.split("\n");

  useLayoutEffect(() => {
    const box = own.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [value]);

  const setRef = (element: HTMLTextAreaElement | null) => {
    own.current = element;
    textareaRef?.(element);
  };

  return (
    <div>
      <div className="relative">
        <div aria-hidden="true" className={cx(boxClass, "pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words border-transparent")}>
          {lines.map((line, index) => {
            const kind = kinds[index];
            const quoteStart = kind === "quote" && kinds[index - 1] !== "quote";
            const quoteEnd = kind === "quote" && kinds[index + 1] !== "quote";
            return (
              <span
                key={index}
                className={cx(
                  "block min-h-[1lh]",
                  kind === "quote" && "-mx-2 bg-[var(--canvas)] px-2 text-[color-mix(in_srgb,var(--ink)_78%,transparent)]",
                  quoteStart && "rounded-t-lg",
                  quoteEnd && "rounded-b-lg",
                  kind === "divider" && "text-transparent [background:linear-gradient(transparent_calc(50%-0.5px),var(--line)_calc(50%-0.5px),var(--line)_calc(50%+0.5px),transparent_calc(50%+0.5px))]",
                  kind === "text" && "text-[var(--ink)]",
                )}
              >
                {line || "​"}
              </span>
            );
          })}
        </div>
        <textarea
          ref={setRef}
          id={id}
          rows={3}
          className={cx(boxClass, "relative block resize-none overflow-hidden whitespace-pre-wrap break-words text-transparent caret-[var(--ink)] selection:bg-[var(--main-soft)] selection:text-transparent")}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      <div className="mt-1.5 flex justify-end gap-1.5">
        <StateButton type="button" className={chipClass} disabled={disabled} onClick={onQuote}>{quoteLabel}</StateButton>
        <StateButton type="button" className={chipClass} disabled={disabled} onClick={onDivider}>{dividerLabel}</StateButton>
      </div>
    </div>
  );
}
