import { describe, expect, test } from "bun:test";
import { learningDay } from "@/domain/day";
import {
  canFinishLesson,
  coreStep,
  isRunning,
  lastStep,
  moveStep,
  quickCheckCount,
  resumeExerciseId,
  stepAt,
  stepForExercise,
  stepOfSection,
  type StoredCards,
  toSections,
  tutorialSections,
  withCorrections,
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

describe("two-pane lesson", () => {
  test("the tutorial lists the hook, every card and the recap in order", () => {
    expect(tutorialSections(lesson).map(({ title, index }) => [index, title])).toEqual(
      [
        [0, "Why this matters"],
        [1, "A"],
        [2, "B"],
        [3, "C"],
        [4, "Recap"],
      ],
    );
  });

  test("an exercise keeps the saved step that Continue already uses", () => {
    expect(stepForExercise(0, COUNT)).toBe(2);
    expect(stepForExercise(2, COUNT)).toBe(6);
    expect(stepForExercise(null, COUNT)).toBe(coreStep(COUNT));
  });

  test("resume opens the first exercise that has no attempt", () => {
    const exercises = [
      { id: "q0", afterCard: 0 },
      { id: "q1", afterCard: 1 },
      { id: "core", afterCard: null },
    ];
    expect(resumeExerciseId(exercises, (id) => id === "q0")).toBe("q1");
    expect(resumeExerciseId(exercises, () => true)).toBeNull();
  });

  test("finishing needs every exercise tried, and never a side quest", () => {
    const exercises = [{ id: "q0" }, { id: "core" }];
    const ready = {
      status: "ready" as const,
      detour: false,
      exercises,
      attempted: (id: string) => id === "q0" || id === "core",
    };
    expect(canFinishLesson(ready)).toBe(true);
    expect(canFinishLesson({ ...ready, attempted: (id) => id === "core" })).toBe(
      false,
    );
    expect(canFinishLesson({ ...ready, detour: true })).toBe(false);
    expect(canFinishLesson({ ...ready, status: "cards_ready" })).toBe(false);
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

test("corrected sections keep the titles, the preview and earlier notes", () => {
  const sections = toSections(lesson).map((section, i) => ({
    ...section,
    body: `new ${i}`,
  }));
  const first = withCorrections(lesson, sections, [{ card: 0, problem: "p0" }]);
  const fixed = withCorrections(first, sections, [{ card: 4, problem: "p4" }]);
  expect(fixed).toEqual({
    ...lesson,
    hook: "new 0",
    cards: lesson.cards.map(({ title }, i) => ({
      title,
      body: `new ${i + 1}`,
    })),
    recap: "new 4",
    corrections: [
      { section: 0, problem: "p0" },
      { section: 4, problem: "p4" },
    ],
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
