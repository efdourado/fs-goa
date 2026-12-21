"use client";

import { Extension, type JSONContent } from "@tiptap/core";
import Blockquote from "@tiptap/extension-blockquote";
import Document from "@tiptap/extension-document";
import HorizontalRule from "@tiptap/extension-horizontal-rule";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { UndoRedo } from "@tiptap/extensions";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useMemo, useRef } from "react";

import { cx, inputClass } from "./ui";

// The page's own hairline, not the stronger control border: a comment box shouldn't shout.
const commentClass = inputClass.replace("border-[var(--control-line)]", "border-[var(--line)]");
/** The editor isn't an input, so the field's focus ring answers to focus anywhere inside it. */
const boxOf = (className: string) => className
  .replace("focus:border-[var(--field-focus)] focus:shadow-[0_0_0_2px_var(--field-halo)]", "focus-within:border-[var(--field-focus)] focus-within:shadow-[0_0_0_2px_var(--field-halo)]");

const OPENS_QUOTE = /^['‘]/;
const CLOSES_QUOTE = /['’]$/;

/**
 * The comment as stored (plain text: a `'…'` quote over one or more lines, a `---` rule) read into the editor's
 * blocks, by the same rules `parseCommentBlocks` prints with. A quote never closed stays plain lines, as it prints.
 */
export function commentToDoc(value: string): JSONContent {
  const lines = value.split("\n");
  const content: JSONContent[] = [];
  const paragraph = (text: string): JSONContent => (text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" });
  let at = 0;
  while (at < lines.length) {
    const line = lines[at].trim();
    if (/^-{3,}$/.test(line)) { content.push({ type: "horizontalRule" }); at += 1; continue; }
    if (OPENS_QUOTE.test(line)) {
      const rest = line.slice(1);
      let end = rest.length > 0 && CLOSES_QUOTE.test(rest) ? at : -1;
      for (let next = at + 1; end < 0 && next < lines.length; next += 1) if (CLOSES_QUOTE.test(lines[next].trim())) end = next;
      if (end >= 0) {
        const quoted = lines.slice(at, end + 1);
        quoted[0] = quoted[0].trimStart().slice(1);
        quoted[quoted.length - 1] = quoted[quoted.length - 1].trimEnd().slice(0, -1);
        content.push({ type: "blockquote", content: quoted.map(paragraph) });
        at = end + 1;
        continue;
      }
    }
    content.push(paragraph(lines[at]));
    at += 1;
  }
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

/** The editor's blocks written back as the stored text: a line per paragraph, `---` for a rule, a quote in `'…'`. */
export function docToComment(doc: PMNode): string {
  const lines: string[] = [];
  doc.forEach((block) => {
    if (block.type.name === "horizontalRule") { lines.push("---"); return; }
    if (block.type.name === "blockquote") {
      const quoted: string[] = [];
      block.forEach((child) => { quoted.push(child.textContent); });
      // A quote with nothing in it yet is nothing to keep.
      if (!quoted.some((line) => line.trim())) return;
      quoted[0] = `'${quoted[0]}`;
      quoted[quoted.length - 1] = `${quoted[quoted.length - 1]}'`;
      lines.push(...quoted);
      return;
    }
    lines.push(block.textContent);
  });
  return lines.join("\n");
}

// A quote holds lines of text, never a rule or another quote.
const Quote = Blockquote.extend({ content: "paragraph+" });

const ROWS = { 1: "min-h-[1lh]", 2: "min-h-[2lh]", 3: "min-h-[3lh]" };

/** Refuses any edit that would take the stored text past the field's limit (deleting is always allowed). */
function lengthLimit(maxLength?: number) {
  return Extension.create({
    name: "commentLengthLimit",
    addProseMirrorPlugins() {
      if (!maxLength) return [];
      return [new Plugin({
        filterTransaction: (tr, state) => {
          if (!tr.docChanged) return true;
          const length = docToComment(tr.doc).length;
          return length <= maxLength || length <= docToComment(state.doc).length;
        },
        props: {
          // Pasted text that doesn't fit goes in up to the limit, as in a plain input, instead of not at all.
          handlePaste: (view, event) => {
            const text = event.clipboardData?.getData("text/plain") ?? "";
            const { from, to } = view.state.selection;
            const room = maxLength - docToComment(view.state.doc).length + view.state.doc.textBetween(from, to, "\n").length;
            if (text.length <= room) return false;
            if (room > 0) view.pasteText(text.slice(0, room));
            return true;
          },
        },
      })];
    },
  });
}

/**
 * The comment box, written the way it prints: `---` and a rule appears, `>` and a space at the start of a line and
 * the line turns into a quote, big mark and all (Enter on an empty line inside it steps back out). What's
 * stored is the same plain text as ever, so a saved comment, the results and the story images read it unchanged.
 *
 * `className` and `rows` dress it as another field: a short text field is a one-line box that grows with its lines.
 */
export function CommentEditor({ id, value, maxLength, disabled, ariaLabel, className, rows, onChange }: {
  id: string;
  value: string;
  maxLength?: number;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  rows?: 1 | 2 | 3;
  onChange: (value: string) => void;
}) {
  // The text last handed up: a value coming back down that matches it is our own echo, not a reset.
  const emitted = useRef(value);
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; });
  const limit = useMemo(() => lengthLimit(maxLength), [maxLength]);
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [Document, Paragraph, Text, Quote, HorizontalRule, UndoRedo, limit],
    content: commentToDoc(value),
    editable: !disabled,
    editorProps: {
      attributes: {
        id,
        role: "textbox",
        "aria-multiline": "true",
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
        class: cx("goa-comment-editor whitespace-pre-wrap break-words outline-none", rows ? ROWS[rows] : "min-h-[4.5rem] leading-6"),
      },
    },
    onUpdate: ({ editor: current }) => {
      const text = docToComment(current.state.doc);
      emitted.current = text;
      onChangeRef.current(text);
    },
  }, [limit]);

  // A value set from outside (a reset after saving, another item's answer) replaces what's in the box.
  useEffect(() => {
    if (!editor || value === emitted.current) return;
    emitted.current = value;
    editor.commands.setContent(commentToDoc(value), { emitUpdate: false });
  }, [editor, value]);

  useEffect(() => { editor?.setEditable(!disabled); }, [editor, disabled]);

  // A label only reaches inputs by itself: a click on this field's lands in the text too.
  useEffect(() => {
    if (!editor) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element;
      if (target.closest?.("label")?.htmlFor === id && !editor.view.dom.parentElement?.contains(target)) editor.commands.focus("end");
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [editor, id]);

  return (
    <div role="presentation" className={cx(boxOf(className ?? commentClass), "cursor-text", disabled && "cursor-not-allowed text-[var(--muted)]")} onMouseDown={(event) => {
      // A click in the box's padding still lands in the text, as in a textarea.
      if (editor && event.target === event.currentTarget) { event.preventDefault(); editor.commands.focus("end"); }
    }}>
      <EditorContent editor={editor} />
    </div>
  );
}
