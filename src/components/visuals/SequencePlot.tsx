"use client";

import { useState } from "react";
import {
  evaluateExpression,
  type SequencePlot as SequencePlotSpec,
} from "@/domain/visual";
import { HEIGHT, PAD, scales, WIDTH } from "./plot";

export function SequencePlot({ plot }: { plot: SequencePlotSpec }) {
  const start = Math.ceil(plot.n[0]);
  const end = Math.floor(plot.n[1]);
  const ns = Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => start + i);
  const points = ns.map((n) => ({
    n,
    y: evaluateExpression(plot.term, { n }),
  }));
  const ys = points.flatMap(({ y }) => (Number.isFinite(y) ? [y] : []));
  const limit = plot.limit;
  const [band, setBand] = useState(0.25);
  const { x, y } = scales(
    plot.n[0],
    plot.n[1],
    Math.min(...ys, limit ?? 0, 0) - 0.5,
    Math.max(...ys, limit ?? 0, 0) + 0.5,
  );

  return (
    <div className="flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={plot.alt}
        className="h-auto w-full"
      >
        {limit !== null ? (
          <>
            <rect
              x={PAD}
              y={y(limit + band)}
              width={WIDTH - 2 * PAD}
              height={Math.max(0, y(limit - band) - y(limit + band))}
              fill="currentColor"
              opacity={0.12}
            />
            <line
              x1={PAD}
              y1={y(limit)}
              x2={WIDTH - PAD}
              y2={y(limit)}
              stroke="currentColor"
            />
          </>
        ) : null}
        {points.map(({ n, y: value }) =>
          Number.isFinite(value) ? (
            <circle
              key={n}
              cx={x(n)}
              cy={y(value)}
              r={3}
              fill={
                limit !== null && Math.abs(value - limit) <= band
                  ? "currentColor"
                  : "none"
              }
              stroke="currentColor"
            />
          ) : null,
        )}
      </svg>
      {limit !== null ? (
        <label className="flex items-center gap-2 text-sm">
          band
          <input
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={band}
            onChange={(event) => setBand(Number(event.target.value))}
          />
          <span>{band.toFixed(2)}</span>
        </label>
      ) : null}
    </div>
  );
}
