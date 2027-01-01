"use client";

import { useState } from "react";
import {
  evaluateExpression,
  type PolarPlot as PolarPlotSpec,
  sampleRange,
} from "@/domain/visual";
import { HEIGHT, PAD, WIDTH } from "./plot";

export function PolarPlot({ plot }: { plot: PolarPlotSpec }) {
  const [params, setParams] = useState(() =>
    Object.fromEntries(plot.params.map((item) => [item.name, item.value])),
  );
  const [theta, setTheta] = useState((plot.t[0] + plot.t[1]) / 2);
  const radius = (t: number) => evaluateExpression(plot.r, { t, ...params });
  const samples = sampleRange(plot.t, 181).map((t) => {
    const r = radius(t);
    return { x: r * Math.cos(t), y: r * Math.sin(t) };
  });
  const extent = Math.max(
    1,
    ...samples.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]),
  );
  const scale = (HEIGHT / 2 - PAD) / extent;
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const r = radius(theta);
  const px = r * Math.cos(theta);
  const py = r * Math.sin(theta);

  return (
    <div className="flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={plot.alt}
        className="h-auto w-full"
      >
        <line x1={PAD} y1={cy} x2={WIDTH - PAD} y2={cy} stroke="currentColor" />
        <line x1={cx} y1={PAD} x2={cx} y2={HEIGHT - PAD} stroke="currentColor" />
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          points={samples
            .map(({ x, y }) => `${cx + x * scale},${cy - y * scale}`)
            .join(" ")}
        />
        <line
          x1={cx}
          y1={cy}
          x2={cx + px * scale}
          y2={cy - py * scale}
          stroke="currentColor"
        />
        <line
          x1={cx}
          y1={cy}
          x2={cx + px * scale}
          y2={cy}
          stroke="currentColor"
          strokeDasharray="4 3"
        />
        <line
          x1={cx + px * scale}
          y1={cy}
          x2={cx + px * scale}
          y2={cy - py * scale}
          stroke="currentColor"
          strokeDasharray="4 3"
        />
        <circle cx={cx + px * scale} cy={cy - py * scale} r={3} fill="currentColor" />
      </svg>
      <label className="flex items-center gap-2 text-sm">
        t
        <input
          type="range"
          min={plot.t[0]}
          max={plot.t[1]}
          step={(plot.t[1] - plot.t[0]) / 180}
          value={theta}
          onChange={(event) => setTheta(Number(event.target.value))}
        />
        <span>
          r = {r.toFixed(2)}, x = {px.toFixed(2)}, y = {py.toFixed(2)}
        </span>
      </label>
      {plot.params.map((item) => (
        <label key={item.name} className="flex items-center gap-2 text-sm">
          {item.name}
          <input
            type="range"
            min={item.min}
            max={item.max}
            step={(item.max - item.min) / 100}
            value={params[item.name]}
            onChange={(event) =>
              setParams((current) => ({
                ...current,
                [item.name]: Number(event.target.value),
              }))
            }
          />
        </label>
      ))}
    </div>
  );
}
