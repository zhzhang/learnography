import { describe, expect, test } from "bun:test";
import { type MasteryExercise, readMastery } from "@/domain/mastery";

const DONE = [{ completed: true }, { completed: true }];

/** Exercises in the order in which the learner tried them. */
const tried = (...scores: (number | null)[]): MasteryExercise[] =>
  scores.map((score, i) => ({
    id: `e${i}`,
    variantOfId: null,
    score,
    lastAttemptAt: score === null ? null : new Date(i * 1000),
  }));
const isMastered = (...scores: number[]) =>
  readMastery(DONE, tried(...scores)).mastered;

describe("mastery", () => {
  test("an average of exactly 0.8 is enough", () => {
    expect(isMastered(0.8, 0.8, 0.8)).toBe(true);
    // Floating point makes this average a little too small.
    expect((0.6 + 0.8 + 1) / 3).toBeLessThan(0.8);
    expect(isMastered(0.6, 0.8, 1)).toBe(true);
    expect(isMastered(1, 0.8, 0.6)).toBe(true);
    expect(isMastered(0.7, 0.7, 1)).toBe(true);
    expect(isMastered(1, 1, 0.4)).toBe(true);
  });

  test("anything less is not", () => {
    expect(isMastered(0.8, 0.8, 0.79)).toBe(false);
    expect(isMastered(0.799, 0.8, 0.8)).toBe(false);
  });

  test("needs three exercises", () => {
    expect(readMastery(DONE, [])).toMatchObject({
      exercises: 0,
      average: null,
      mastered: false,
    });
    expect(isMastered(1, 1)).toBe(false);
    expect(readMastery(DONE, tried(1, 1, null))).toMatchObject({
      exercises: 2,
      average: 1,
      mastered: false,
    });
  });

  test("only the last three count", () => {
    expect(isMastered(0, 0, 1, 1, 1)).toBe(true);
    expect(isMastered(1, 1, 1, 0.5, 0.5)).toBe(false);
  });

  test("needs every planned lesson", () => {
    const scores = tried(1, 1, 1);
    expect(readMastery([], scores).mastered).toBe(false);
    expect(
      readMastery([{ completed: true }, { completed: false }], scores),
    ).toMatchObject({ lessonsDone: 1, lessonsPlanned: 2, mastered: false });
  });

  test("a variant takes the place of the exercise that it replaced", () => {
    const [first, second, failed] = tried(1, 1, 0.2);
    const variant = {
      id: "v1",
      variantOfId: failed.id,
      score: 0.9,
      lastAttemptAt: new Date(9000),
    };
    const again = { ...variant, id: "v2", variantOfId: "v1", score: 0.3 };
    expect(readMastery(DONE, [first, second, failed]).mastered).toBe(false);
    expect(readMastery(DONE, [first, second, failed, variant])).toMatchObject({
      exercises: 3,
      mastered: true,
    });
    // A variant that was not tried yet changes nothing.
    expect(
      readMastery(DONE, [
        first,
        second,
        failed,
        variant,
        { ...again, score: null, lastAttemptAt: null },
      ]).mastered,
    ).toBe(true);
    expect(
      readMastery(DONE, [
        first,
        second,
        failed,
        variant,
        { ...again, lastAttemptAt: new Date(10_000) },
      ]),
    ).toMatchObject({ exercises: 3, mastered: false });
  });
});
