import { scaleLinear } from "d3-scale";

export const WIDTH = 320;
export const HEIGHT = 200;
export const PAD = 28;

export function scales(
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
) {
  return {
    x: scaleLinear().domain([xMin, xMax]).range([PAD, WIDTH - PAD]),
    y: scaleLinear().domain([yMin, yMax]).range([HEIGHT - PAD, PAD]),
  };
}

export function polyline(
  points: { x: number; y: number }[],
  x: (value: number) => number,
  y: (value: number) => number,
): string {
  return points
    .filter(({ y: value }) => Number.isFinite(value))
    .map(({ x: px, y: py }) => `${x(px)},${y(py)}`)
    .join(" ");
}
