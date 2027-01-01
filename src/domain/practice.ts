export const PRACTICE_LEVELS = ["easier", "similar", "harder"] as const;
export type PracticeLevel = (typeof PRACTICE_LEVELS)[number];

export const PRACTICE_COUNT = 3;

const SHIFT: Record<PracticeLevel, number> = {
  easier: -1,
  similar: 0,
  harder: 1,
};

/** `base` is the difficulty of the latest exercise, from 1 to 5. */
export function targetDifficulty(base: number, level: PracticeLevel): number {
  return Math.min(5, Math.max(1, base + SHIFT[level]));
}
