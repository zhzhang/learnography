"use client";

import { Chart } from "@/components/visuals/Chart";
import { FunctionPlot } from "@/components/visuals/FunctionPlot";
import { PolarPlot } from "@/components/visuals/PolarPlot";
import { SequencePlot } from "@/components/visuals/SequencePlot";
import { VectorPlot } from "@/components/visuals/VectorPlot";
import { WaveSum } from "@/components/visuals/WaveSum";
import { parseVisualJson } from "@/domain/visual";

/** Draws one fenced visual block, or its alt text when it cannot be drawn. */
export function LessonVisual({ json }: { json: string }) {
  const { visual, issues } = parseVisualJson(json);
  if (!visual || issues.length > 0) {
    const alt =
      visual?.alt ??
      (() => {
        try {
          const value = JSON.parse(json) as { alt?: string };
          return value.alt ?? "This visual cannot be drawn.";
        } catch {
          return "This visual cannot be drawn.";
        }
      })();
    return (
      <p role="img" aria-label={alt} className="text-sm text-zinc-600 dark:text-zinc-400">
        {alt}
      </p>
    );
  }
  return (
    <figure
      data-lesson-visual={visual.kind}
      className="flex flex-col gap-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"
    >
      {visual.title ? (
        <figcaption className="text-sm font-medium">{visual.title}</figcaption>
      ) : null}
      {visual.kind === "function-plot" ? <FunctionPlot plot={visual} /> : null}
      {visual.kind === "polar-plot" ? <PolarPlot plot={visual} /> : null}
      {visual.kind === "wave-sum" ? <WaveSum plot={visual} /> : null}
      {visual.kind === "vector-plot" ? <VectorPlot plot={visual} /> : null}
      {visual.kind === "sequence-plot" ? <SequencePlot plot={visual} /> : null}
      {visual.kind === "chart" ? <Chart plot={visual} /> : null}
    </figure>
  );
}
