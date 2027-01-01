import { describe, expect, test } from "bun:test";
import { learningDay } from "@/domain/day";
import {
  applyCorrections,
  coreStep,
  isRunning,
  lastStep,
  moveStep,
  quickCheckCount,
  stepAt,
  stepOfSection,
  type StoredCards,
  toSections,
} from "@/domain/lesson";
import { targetDifficulty } from "@/domain/practice";

const lesson: StoredCards = {
  hook: "hook",
  cards: [
    { title: "A", body: "a" },
    { title: "B", body: "b" },
    { title: "C", body: "c" },
  ],
  recap: "recap",
  nextPreview: null,
  corrections: [],
};
const COUNT = lesson.cards.length;

describe("lesson steps", () => {
  test("run from the hook over the cards to the core exercise and the recap", () => {
    const steps = Array.from({ length: lastStep(COUNT) + 1 }, (_, i) =>
      stepAt(i, COUNT),
    );
    expect(steps).toEqual([
      { kind: "hook" },
      { kind: "card", card: 0 },
      { kind: "checks", card: 0 },
      { kind: "card", card: 1 },
      { kind: "checks", card: 1 },
      { kind: "card", card: 2 },
      { kind: "checks", card: 2 },
      { kind: "core" },
      { kind: "recap" },
    ]);
  });

  test("moving skips the cards without a quick check", () => {
    expect(moveStep(1, 1, COUNT, [])).toBe(3);
    expect(moveStep(1, 1, COUNT, [0])).toBe(2);
    expect(moveStep(5, 1, COUNT, [0])).toBe(coreStep(COUNT));
    expect(moveStep(3, -1, COUNT, [0])).toBe(2);
    expect(moveStep(3, -1, COUNT, [])).toBe(1);
  });

  test("moving stops at both ends", () => {
    expect(moveStep(0, -1, COUNT, [])).toBe(0);
    expect(moveStep(lastStep(COUNT), 1, COUNT, [])).toBe(lastStep(COUNT));
  });

  test("a section maps to the step that shows it", () => {
    const steps = toSections(lesson).map((_, i) => stepOfSection(i, COUNT));
    expect(steps.map((step) => stepAt(step, COUNT))).toEqual([
      { kind: "hook" },
      { kind: "card", card: 0 },
      { kind: "card", card: 1 },
      { kind: "card", card: 2 },
      { kind: "recap" },
    ]);
  });

  test("longer lessons have three quick checks", () => {
    expect([3, 4, 5].map(quickCheckCount)).toEqual([2, 3, 3]);
  });
});

test("only a lesson with a background job is running", () => {
  const statuses = [
    "planned",
    "generating",
    "cards_ready",
    "ready",
    "failed",
  ] as const;
  expect(statuses.filter(isRunning)).toEqual(["generating", "cards_ready"]);
});

describe("applyCorrections", () => {
  test("replaces the hook, a card and the recap, and keeps a note of each", () => {
    const fix = (card: number) => ({
      card,
      problem: `p${card}`,
      replacement: `new ${card}`,
    });
    const fixed = applyCorrections(lesson, [fix(0), fix(2), fix(4)]);
    expect(fixed.hook).toBe("new 0");
    expect(fixed.cards.map(({ body }) => body)).toEqual(["a", "new 2", "c"]);
    expect(fixed.cards[1].title).toBe("B");
    expect(fixed.recap).toBe("new 4");
    expect(fixed.corrections).toEqual([
      { section: 0, problem: "p0" },
      { section: 2, problem: "p2" },
      { section: 4, problem: "p4" },
    ]);
  });

  test("keeps the notes of an earlier round", () => {
    const first = applyCorrections(lesson, [
      { card: 1, problem: "first", replacement: "x" },
    ]);
    const second = applyCorrections(first, [
      { card: 1, problem: "second", replacement: "y" },
    ]);
    expect(second.cards[0].body).toBe("y");
    expect(second.corrections.map((c) => c.problem)).toEqual([
      "first",
      "second",
    ]);
  });
});

describe("learningDay", () => {
  const zone = "America/Los_Angeles";

  test("ends at 3 a.m. in the learner's timezone", () => {
    expect(learningDay(new Date("2026-12-31T10:59:59Z"), zone)).toBe(
      "2026-12-30",
    );
    expect(learningDay(new Date("2026-12-31T11:00:00Z"), zone)).toBe(
      "2026-12-31",
    );
  });

  test("crosses months, years and clock changes", () => {
    expect(learningDay(new Date("2027-01-01T09:00:00Z"), zone)).toBe(
      "2026-12-31",
    );
    // Clocks go from 2 a.m. to 3 a.m. on 2026-03-08.
    expect(learningDay(new Date("2026-03-08T09:59:00Z"), zone)).toBe(
      "2026-03-07",
    );
    expect(learningDay(new Date("2026-03-08T10:00:00Z"), zone)).toBe(
      "2026-03-08",
    );
  });
});

test("practice difficulty moves by one and stays between 1 and 5", () => {
  expect(targetDifficulty(3, "easier")).toBe(2);
  expect(targetDifficulty(3, "similar")).toBe(3);
  expect(targetDifficulty(3, "harder")).toBe(4);
  expect(targetDifficulty(1, "easier")).toBe(1);
  expect(targetDifficulty(5, "harder")).toBe(5);
});
