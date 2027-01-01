"use client";

import { useEffect, useRef } from "react";
import type { TypstCompileState } from "@/components/useTypstCompile";

const STATUS_TEXT: Record<TypstCompileState["status"], string> = {
  empty: "Waiting for input",
  compiling: "Compiling…",
  ready: "Compiled",
  error: "Does not compile",
};

/** typst.ts puts the page size on the root `<svg>` as unitless pixels. */
export function svgPixelSize(
  svg: string,
): { width: number; height: number } | undefined {
  const root = svg.match(/<svg\b[^>]*>/)?.[0];
  if (!root) {
    return undefined;
  }
  const width = Number(root.match(/\bwidth="([\d.]+)"/)?.[1]);
  const height = Number(root.match(/\bheight="([\d.]+)"/)?.[1]);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined;
  }
  return { width, height };
}

function SvgImage({ svg, stale }: { svg: string; stale: boolean }) {
  const ref = useRef<HTMLImageElement>(null);
  const size = svgPixelSize(svg);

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
      width={size?.width}
      height={size?.height}
      // Tailwind's reset sets max-width: 100% on images, which would shrink the
      // preview to the box. Keep the compiled size and let a wide formula scroll.
      className={`h-auto max-w-none rounded bg-white ${stale ? "opacity-50" : ""}`}
    />
  );
}

export function TypstPreview({
  status,
  svg,
  error,
  onWidth,
}: TypstCompileState & { onWidth?: (width: number) => void }) {
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section || !onWidth) {
      return;
    }
    const report = () => {
      const style = getComputedStyle(section);
      const width =
        section.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight);
      if (width > 0) {
        onWidth(Math.floor(width));
      }
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(section);
    return () => observer.disconnect();
  }, [onWidth]);

  return (
    <section
      ref={sectionRef}
      aria-label="Preview"
      className="flex min-h-40 min-w-0 max-w-full flex-col gap-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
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
        <div className="max-w-full min-w-0 overflow-x-auto">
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
