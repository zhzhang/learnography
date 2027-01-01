"use client";

import { useState } from "react";
import {
  sampleRange,
  type WaveSum as WaveSumSpec,
  waveValue,
} from "@/domain/visual";
import { HEIGHT, PAD, polyline, scales, WIDTH } from "./plot";

export function WaveSum({ plot }: { plot: WaveSumSpec }) {
  const [on, setOn] = useState(() => plot.waves.map(() => true));
  const ts = sampleRange(plot.t, 121);
  const waves = plot.waves.map((wave) =>
    ts.map((t) => ({ x: t, y: waveValue(wave, t) })),
  );
  const sum = ts.map((t) => ({
    x: t,
    y: plot.waves.reduce(
      (total, wave, i) => total + (on[i] ? waveValue(wave, t) : 0),
      0,
    ),
  }));
  const ys = [...waves.flat(), ...sum].map(({ y }) => y);
  const { x, y } = scales(
    plot.t[0],
    plot.t[1],
    Math.min(-1, ...ys),
    Math.max(1, ...ys),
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
        {waves.map((wave, i) =>
          on[i] ? (
            <polyline
              key={i}
              fill="none"
              stroke="currentColor"
              strokeOpacity={0.35}
              points={polyline(wave, x, y)}
            />
          ) : null,
        )}
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          points={polyline(sum, x, y)}
        />
      </svg>
      <ul className="flex flex-col gap-1 text-sm">
        {plot.waves.map((wave, i) => (
          <li key={i}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={on[i]}
                onChange={() =>
                  setOn((current) =>
                    current.map((value, j) => (j === i ? !value : value)),
                  )
                }
              />
              frequency {wave.frequency}, amplitude {wave.amplitude}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
