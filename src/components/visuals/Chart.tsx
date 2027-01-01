"use client";

import { useState } from "react";
import type { Chart as ChartSpec } from "@/domain/visual";
import { HEIGHT, PAD, scales, WIDTH } from "./plot";

export function Chart({ plot }: { plot: ChartSpec }) {
  const [active, setActive] = useState<number | null>(null);
  const xs = plot.points.map(([x]) => x);
  const ys = plot.points.map(([, y]) => y);
  const { x, y } = scales(
    Math.min(...xs),
    Math.max(...xs) === Math.min(...xs) ? Math.min(...xs) + 1 : Math.max(...xs),
    Math.min(0, ...ys),
    Math.max(...ys) === Math.min(0, ...ys) ? Math.max(...ys) + 1 : Math.max(...ys),
  );
  const point = active === null ? null : plot.points[active];

  return (
    <div className="flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={plot.alt}
        className="h-auto w-full"
      >
        <line x1={PAD} y1={y(0)} x2={WIDTH - PAD} y2={y(0)} stroke="currentColor" />
        {plot.type === "line" ? (
          <polyline
            fill="none"
            stroke="currentColor"
            points={plot.points.map(([px, py]) => `${x(px)},${y(py)}`).join(" ")}
          />
        ) : null}
        {plot.points.map(([px, py], i) =>
          plot.type === "bar" ? (
            <rect
              key={i}
              x={x(px) - 6}
              y={Math.min(y(py), y(0))}
              width={12}
              height={Math.abs(y(py) - y(0))}
              fill="currentColor"
              onMouseEnter={() => setActive(i)}
            />
          ) : (
            <circle
              key={i}
              cx={x(px)}
              cy={y(py)}
              r={4}
              fill="currentColor"
              onMouseEnter={() => setActive(i)}
            />
          ),
        )}
      </svg>
      <p className="text-sm">
        {point
          ? `${plot.xLabel}: ${point[0]}, ${plot.yLabel}: ${point[1]}`
          : `${plot.xLabel} / ${plot.yLabel}`}
      </p>
    </div>
  );
}
