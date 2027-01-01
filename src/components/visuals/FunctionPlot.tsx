"use client";

import { useMemo, useState } from "react";
import {
  evaluateExpression,
  type FunctionPlot as FunctionPlotSpec,
  sampleRange,
} from "@/domain/visual";
import { HEIGHT, PAD, polyline, scales, WIDTH } from "./plot";

export function FunctionPlot({ plot }: { plot: FunctionPlotSpec }) {
  const [params, setParams] = useState(() =>
    Object.fromEntries(plot.params.map((item) => [item.name, item.value])),
  );
  const xs = sampleRange(plot.x, 81);
  const curves = plot.curves.map((curve) =>
    xs.map((x) => ({
      x,
      y: evaluateExpression(curve.expr, { x, ...params }),
    })),
  );
  const ys = curves.flatMap((curve) =>
    curve.flatMap(({ y }) => (Number.isFinite(y) ? [y] : [])),
  );
  const yMin = Math.min(-1, ...ys, 0);
  const yMax = Math.max(1, ...ys, 0);
  const { x, y } = useMemo(
    () => scales(plot.x[0], plot.x[1], yMin, yMax),
    [plot.x, yMin, yMax],
  );

  return (
    <div className="flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={plot.alt}
        className="h-auto w-full"
      >
        <line x1={PAD} y1={y(0)} x2={WIDTH - PAD} y2={y(0)} stroke="currentColor" />
        <line x1={x(0)} y1={PAD} x2={x(0)} y2={HEIGHT - PAD} stroke="currentColor" />
        {curves.map((curve, i) => (
          <polyline
            key={plot.curves[i].label}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            points={polyline(curve, x, y)}
          />
        ))}
      </svg>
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
          <span>{params[item.name].toFixed(2)}</span>
        </label>
      ))}
    </div>
  );
}
