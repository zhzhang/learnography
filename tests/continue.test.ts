import { describe, expect, test } from "bun:test";
import {
  type ConceptCandidate,
  needsPractice,
  type OpenSession,
  pickConcept,
  pickPracticeReturn,
  pickSession,
} from "@/domain/continue";

const at = (minute: number) => new Date(minute * 60_000);
const session = (
  minute: number,
  values: Partial<OpenSession> = {},
): OpenSession => ({
  kind: "lesson",
  detour: null,
  waits: false,
  lastActiveAt: at(minute),
  ...values,
});

describe("the session to continue", () => {
  test("is the one that the learner left last", () => {
    const latest = session(3);
    expect(pickSession([session(1), latest, session(2)], true)).toBe(latest);
    expect(pickSession([], true)).toBeNull();
  });

  test("is never a side quest that is over", () => {
    const lesson = session(1);
    for (const detour of ["passed", "already_known"] as const) {
      expect(pickSession([session(2, { detour }), lesson], true)).toBe(lesson);
      expect(pickSession([session(2, { detour })], true)).toBeNull();
    }
  });

  test("is the side quest while the lesson waits for it", () => {
    const detour = session(1, { detour: "active" });
    expect(pickSession([session(2, { waits: true }), detour], true)).toBe(detour);
  });

  test("can be a review, unless nothing is left to review", () => {
    const review = session(2, { kind: "review" });
    const lesson = session(1);
    expect(pickSession([review, lesson], true)).toBe(review);
    expect(pickSession([review, lesson], false)).toBe(lesson);
  });
});

describe("a practice exercise to return to", () => {
  const practice = (minute: number) => ({
    conceptId: "c",
    title: "Hilbert Space",
    exerciseId: "e",
    lastActiveAt: at(minute),
  });

  test("wins when it is later than the open session", () => {
    const latest = practice(3);
    expect(pickPracticeReturn([practice(1), latest], session(2))).toBe(latest);
    expect(pickPracticeReturn([practice(1)], session(2))).toBeNull();
    expect(pickPracticeReturn([], session(1))).toBeNull();
    expect(pickPracticeReturn([latest], null)).toBe(latest);
  });
});

describe("the concept to go on with", () => {
  const concept = (
    minute: number,
    values: Partial<ConceptCandidate> = {},
  ): ConceptCandidate => ({
    state: "learning",
    lessonsPlanned: 2,
    lessonsDone: 1,
    lastActiveAt: at(minute),
    ...values,
  });

  test("is the latest one that is not known or mastered", () => {
    const open = concept(1);
    expect(
      pickConcept([
        concept(3, { state: "known" }),
        open,
        concept(2, { state: "mastered" }),
      ]),
    ).toBe(open);
    expect(pickConcept([])).toBeNull();
  });

  test("needs practice when its lessons are done", () => {
    expect(needsPractice(concept(1))).toBe(false);
    expect(needsPractice(concept(1, { lessonsDone: 2 }))).toBe(true);
    expect(
      needsPractice(concept(1, { lessonsPlanned: 0, lessonsDone: 0 })),
    ).toBe(false);
  });
});
