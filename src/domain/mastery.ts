import { PASS_SCORE } from "./grading";

export const EXERCISES_FOR_MASTERY = 3;

/** An exercise of the concept that is not a quick check. */
export type MasteryExercise = {
  id: string;
  variantOfId: string | null;
  /** The best score, or null without a graded attempt. */
  score: number | null;
  lastAttemptAt: Date | null;
};

export type Mastery = {
  lessonsDone: number;
  lessonsPlanned: number;
  /** How many of the last three exercises exist so far. */
  exercises: number;
  /** Their average score, or null without one. */
  average: number | null;
  mastered: boolean;
};

/**
 * A concept is mastered when its planned lessons are complete and its last three
 * exercises average 0.8. An exercise and its variants count as one, with the
 * score of the version that the learner tried last. Otherwise a detour would
 * leave a failed exercise behind.
 */
export function readMastery(
  lessons: { completed: boolean }[],
  exercises: MasteryExercise[],
): Mastery {
  const parents = new Map(exercises.map((e) => [e.id, e.variantOfId]));
  const rootOf = (id: string): string => {
    const parent = parents.get(id);
    return parent ? rootOf(parent) : id;
  };
  const latest = new Map<string, { score: number; at: number }>();
  for (const { id, score, lastAttemptAt } of exercises) {
    if (score === null || lastAttemptAt === null) {
      continue;
    }
    const at = lastAttemptAt.getTime();
    const other = latest.get(rootOf(id));
    if (!other || other.at < at) {
      latest.set(rootOf(id), { score, at });
    }
  }
  const scores = [...latest.values()]
    .sort((a, b) => b.at - a.at)
    .slice(0, EXERCISES_FOR_MASTERY)
    .map(({ score }) => score);
  const average =
    scores.length > 0
      ? scores.reduce((sum, score) => sum + score, 0) / scores.length
      : null;
  const lessonsDone = lessons.filter(({ completed }) => completed).length;
  return {
    lessonsDone,
    lessonsPlanned: lessons.length,
    exercises: scores.length,
    average,
    mastered:
      lessons.length > 0 &&
      lessonsDone === lessons.length &&
      scores.length === EXERCISES_FOR_MASTERY &&
      // (0.6 + 0.8 + 1) / 3 is a little less than 0.8 in floating point.
      average! >= PASS_SCORE - 1e-9,
  };
}
