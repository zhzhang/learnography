"use client";

import { type PointerEvent, useState } from "react";
import type { VectorPlot as VectorPlotSpec } from "@/domain/visual";
import { HEIGHT, PAD, WIDTH } from "./plot";

export function VectorPlot({ plot }: { plot: VectorPlotSpec }) {
  const [vectors, setVectors] = useState(() =>
    plot.vectors.map((vector) => [...vector.to] as [number, number]),
  );
  const extent = Math.max(
    1,
    ...vectors.flatMap(([x, y]) => [Math.abs(x), Math.abs(y)]),
  );
  const scale = (HEIGHT / 2 - PAD) / extent;
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const sum = vectors.reduce(
    (total, [x, y]) => [total[0] + x, total[1] + y] as [number, number],
    [0, 0],
  );
  const first = vectors[0];
  const second = vectors[1] ?? [0, 0];
  const denom = second[0] ** 2 + second[1] ** 2 || 1;
  const projScale = (first[0] * second[0] + first[1] * second[1]) / denom;
  const projection: [number, number] = [
    projScale * second[0],
    projScale * second[1],
  ];

  const move = (index: number, event: PointerEvent<SVGCircleElement>) => {
    const svg = event.currentTarget.ownerSVGElement;
    if (!svg) {
      return;
    }
    const box = svg.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * WIDTH;
    const y = ((event.clientY - box.top) / box.height) * HEIGHT;
    setVectors((current) =>
      current.map((vector, i) =>
        i === index ? [(x - cx) / scale, (cy - y) / scale] : vector,
      ),
    );
  };

  const arrow = ([x, y]: [number, number], dashed = false) => (
    <line
      x1={cx}
      y1={cy}
      x2={cx + x * scale}
      y2={cy - y * scale}
      stroke="currentColor"
      strokeDasharray={dashed ? "4 3" : undefined}
    />
  );

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={plot.alt}
      className="h-auto w-full touch-none"
    >
      <line x1={PAD} y1={cy} x2={WIDTH - PAD} y2={cy} stroke="currentColor" />
      <line x1={cx} y1={PAD} x2={cx} y2={HEIGHT - PAD} stroke="currentColor" />
      {vectors.map((vector, i) => (
        <g key={plot.vectors[i].label}>
          {arrow(vector)}
          {plot.show === "components" ? (
            <>
              {arrow([vector[0], 0], true)}
              <line
                x1={cx + vector[0] * scale}
                y1={cy}
                x2={cx + vector[0] * scale}
                y2={cy - vector[1] * scale}
                stroke="currentColor"
                strokeDasharray="4 3"
              />
            </>
          ) : null}
          <circle
            cx={cx + vector[0] * scale}
            cy={cy - vector[1] * scale}
            r={6}
            fill="currentColor"
            onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                move(i, event);
              }
            }}
          />
        </g>
      ))}
      {plot.show === "sum" ? arrow(sum, true) : null}
      {plot.show === "projection" ? arrow(projection, true) : null}
    </svg>
  );
}
