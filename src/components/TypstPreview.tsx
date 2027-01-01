"use client";

import { useEffect, useRef } from "react";
import type { TypstCompileState } from "@/components/useTypstCompile";

const STATUS_TEXT: Record<TypstCompileState["status"], string> = {
  empty: "Waiting for input",
  compiling: "Compiling…",
  ready: "Compiled",
  error: "Does not compile",
};

function SvgImage({ svg, stale }: { svg: string; stale: boolean }) {
  const ref = useRef<HTMLImageElement>(null);

  // An <img> cannot run scripts from the SVG, unlike injected markup.
  useEffect(() => {
    const url = URL.createObjectURL(
      new Blob([svg], { type: "image/svg+xml" }),
    );
    if (ref.current) {
      ref.current.src = url;
    }
    return () => URL.revokeObjectURL(url);
  }, [svg]);

  return (
    // next/image does not support blob URLs.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      alt="Rendered answer"
      className={`max-w-full rounded bg-white ${stale ? "opacity-50" : ""}`}
    />
  );
}

export function TypstPreview({ status, svg, error }: TypstCompileState) {
  return (
    <section
      aria-label="Preview"
      className="flex min-h-40 flex-col gap-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <div className="flex items-center justify-between gap-3 text-sm">
        <h2 className="font-medium">Preview</h2>
        <p role="status" className="text-zinc-500 dark:text-zinc-400">
          {STATUS_TEXT[status]}
        </p>
      </div>

      {error ? (
        <pre
          role="alert"
          className="whitespace-pre-wrap rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200"
        >
          {error}
        </pre>
      ) : null}

      {svg ? (
        <div className="overflow-x-auto">
          <SvgImage svg={svg} stale={error !== null} />
        </div>
      ) : null}

      {!svg && !error ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {status === "compiling"
            ? "Loading the Typst compiler. The first load takes a moment."
            : "Your rendered answer will appear here."}
        </p>
      ) : null}
    </section>
  );
}
