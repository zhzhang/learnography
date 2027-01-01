"use client";

import { useCallback, useRef, useState } from "react";
import { TypstPreview } from "@/components/TypstPreview";
import { useTypstCompile } from "@/components/useTypstCompile";
import {
  insertSnippet,
  MATH_SNIPPETS,
  toPreviewSource,
  toTypstSource,
  type MathInputMode,
  type MathSnippet,
} from "@/lib/typst-source";

const FIELD_CLASS =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-950";

const MODES: { mode: MathInputMode; label: string }[] = [
  { mode: "formula", label: "Formula" },
  { mode: "proof", label: "Text and formulas" },
];

export type MathInputProps = {
  mode: MathInputMode;
  value: string;
  onModeChange: (mode: MathInputMode) => void;
  onChange: (value: string) => void;
  /** Receives Typst source that has compiled. */
  onSubmit: (typstSource: string) => void;
  /** True while the last submission is being graded. */
  pending?: boolean;
};

export function MathInput({
  mode,
  value,
  onModeChange,
  onChange,
  onSubmit,
  pending = false,
}: MathInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [previewWidth, setPreviewWidth] = useState<number>();
  const onPreviewWidth = useCallback((width: number) => {
    setPreviewWidth((previous) => (previous === width ? previous : width));
  }, []);
  const source =
    previewWidth === undefined
      ? null
      : toPreviewSource(mode, value, previewWidth);
  const compiled = useTypstCompile(source);
  // The proof page needs the box width, which is known after the first layout.
  const compile =
    previewWidth === undefined && value.trim()
      ? { ...compiled, status: "compiling" as const }
      : compiled;

  function handleSnippet(snippet: MathSnippet) {
    const field = mode === "formula" ? inputRef.current : textareaRef.current;
    const next = insertSnippet(
      value,
      field?.selectionStart ?? value.length,
      field?.selectionEnd ?? value.length,
      snippet,
      mode,
    );
    onChange(next.value);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(next.cursor, next.cursor);
    });
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (compile.status === "ready" && !pending) {
          onSubmit(toTypstSource(mode, value));
        }
      }}
    >
      <div role="group" aria-label="Input mode" className="flex gap-2">
        {MODES.map((item) => (
          <button
            key={item.mode}
            type="button"
            aria-pressed={mode === item.mode}
            className="rounded-full border border-zinc-300 px-3 py-1 text-sm aria-pressed:border-transparent aria-pressed:bg-foreground aria-pressed:text-background dark:border-zinc-700"
            onClick={() => onModeChange(item.mode)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        role="group"
        aria-label="Symbols"
        className="flex flex-wrap gap-1.5"
      >
        {MATH_SNIPPETS.map((snippet) => (
          <button
            key={snippet.id}
            type="button"
            aria-label={`Insert ${snippet.formula}`}
            title={snippet.formula}
            className="min-w-8 rounded-md border border-zinc-200 px-2 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
            onClick={() => handleSnippet(snippet)}
          >
            {snippet.label}
          </button>
        ))}
      </div>

      <label className="flex flex-col gap-2 text-sm font-medium">
        Your answer
        {mode === "formula" ? (
          <input
            ref={inputRef}
            className={FIELD_CLASS}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder="(a + b) / 2"
            spellCheck={false}
            autoComplete="off"
          />
        ) : (
          <textarea
            ref={textareaRef}
            className={`${FIELD_CLASS} min-h-56`}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder="Write text, with math between $ signs."
            spellCheck={false}
          />
        )}
      </label>

      <TypstPreview {...compile} onWidth={onPreviewWidth} />

      <button
        type="submit"
        disabled={compile.status !== "ready" || pending}
        className="self-start rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background disabled:cursor-not-allowed disabled:opacity-40"
      >
        Submit
      </button>
    </form>
  );
}
