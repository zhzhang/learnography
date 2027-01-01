import { describe, expect, test } from "bun:test";
import type { StoredCards } from "@/domain/lesson";
import {
  applyTutorEdits,
  leaksSecret,
  TUTOR_REFUSAL,
  ungradedSecrets,
} from "@/domain/tutor";
import { tutorLesson } from "@/llm/tasks/tutor-lesson";

const cards: StoredCards = {
  hook: "Absolute value is a distance.",
  cards: [
    {
      title: "Distance from zero",
      body: "The absolute value of $x$ is the distance between $x$ and $0$.",
    },
    { title: "B", body: "Second card." },
    { title: "C", body: "Third card." },
  ],
  recap: "A distance is never negative.",
  nextPreview: null,
  corrections: [],
};

describe("tutor edits", () => {
  test("a matching edit is saved on the card and noted as a correction", () => {
    const { cards: next, applied } = applyTutorEdits(cards, [
      {
        section: 1,
        find: "the distance between $x$ and $0$",
        replace: "the distance between $x$ and $0$ on the number line",
        problem: "The definition did not say where the distance is measured.",
      },
    ]);
    expect(applied).toHaveLength(1);
    expect(next.cards[0].body).toContain("on the number line");
    expect(next.corrections).toEqual([
      {
        section: 1,
        problem: "The definition did not say where the distance is measured.",
      },
    ]);
  });

  test("an edit that does not match is left out", () => {
    const { cards: next, applied } = applyTutorEdits(cards, [
      {
        section: 1,
        find: "this sentence is not in the card",
        replace: "replacement",
        problem: "No match.",
      },
    ]);
    expect(applied).toEqual([]);
    expect(next).toEqual(cards);
  });
});

describe("answer keys", () => {
  const secrets = ungradedSecrets([
    {
      id: "q",
      graded: false,
      solution: "The sum of the two distances is $9$.",
      numericValue: 9,
      correctOption: null,
      options: null,
    },
    {
      id: "core",
      graded: true,
      solution: "The solutions are $8$ and $-2$.",
      numericValue: null,
      correctOption: null,
      options: null,
    },
  ]);

  test("an ungraded solution is a leak, and a graded one is not", () => {
    expect(leaksSecret("The sum of the two distances is $9$.", secrets)).toBe(
      true,
    );
    expect(leaksSecret("The solutions are $8$ and $-2$.", secrets)).toBe(false);
    expect(leaksSecret(TUTOR_REFUSAL, secrets)).toBe(false);
  });
});

test("the tutor task rejects an answer key in its input", () => {
  const input = {
    concept: { title: "Absolute Value", summary: "s", level: "middle" as const },
    objective: "o",
    cards: [{ title: "t", body: "b" }],
    exercises: [
      {
        key: "core",
        kind: "numeric" as const,
        prompt: "p",
        options: null,
        hints: [],
        afterCard: null,
        graded: false,
        attempts: 0,
        lastAnswer: null,
        answerKey: { solution: "secret" },
      },
    ],
    history: [],
    question: "What is a hint?",
  };
  expect(() => tutorLesson.input.parse(input)).toThrow();
});

test("the tutor task rejects an edit that is not in the section", () => {
  const input = {
    concept: { title: "Absolute Value", summary: "s", level: "middle" as const },
    objective: "o",
    cards: [{ title: "t", body: "A distance is never negative." }],
    exercises: [],
    history: [],
    question: "Please fix this.",
  };
  expect(
    tutorLesson.check!(
      {
        reply: "I will fix it.",
        edits: [
          {
            section: 0,
            find: "missing passage",
            replace: "new",
            problem: "Unclear.",
          },
        ],
      },
      input,
    ),
  ).toHaveLength(1);
});
