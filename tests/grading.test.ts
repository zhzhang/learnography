import { describe, expect, test } from "bun:test";
import {
  canOpenSolution,
  canReopen,
  gradeByCode,
  newerProgress,
  NO_PROGRESS,
  type GradedItem,
  isBlankAnswer,
  parseNumber,
  scoreItems,
  settleDispute,
  toGradedItems,
} from "@/domain/grading";

describe("isBlankAnswer", () => {
  test.each([
    "",
    "  \n\t",
    "$ $",
    "$$",
    "// I do not know",
    "/* nothing\nhere */",
    "$ /* x */ $",
    "...",
    "~",
    "// a\n// b",
  ])("is blank: %j", (source) => {
    expect(isBlankAnswer(source)).toBe(true);
  });

  test.each(["0", "$x$", "No.", "$emptyset$", "∅", "x // note", "证明"])(
    "has content: %j",
    (source) => {
      expect(isBlankAnswer(source)).toBe(false);
    },
  );
});

describe("numbers", () => {
  test.each([
    ["12", 12],
    [" -0.5 ", -0.5],
    ["\u22123", -3],
    ["2/4", 0.5],
    ["-2 / 4", -0.5],
    [".5", 0.5],
    ["1e3", 1000],
  ])("reads %j", (text, value) => {
    expect(parseNumber(text)).toBe(value);
  });

  test.each(["", "x", "1/0", "1,5", "3 4", "1/2/3", "Infinity", "0x10"])(
    "does not read %j",
    (text) => {
      expect(parseNumber(text)).toBeNull();
    },
  );
});

describe("gradeByCode", () => {
  const key = {
    solution: "s",
    correctOption: null,
    numericValue: null,
    tolerance: null,
  };

  test("compares a number within the tolerance", () => {
    const grade = (answer: string, tolerance: number | null = null) =>
      gradeByCode("numeric", { ...key, numericValue: 0.3, tolerance }, answer);
    expect(grade("3/10")).toBe(true);
    expect(grade("0.31")).toBe(false);
    expect(grade("0.31", 0.01)).toBe(true);
    expect(grade("about 0.3")).toBeNull();
  });

  test("compares the index of an option", () => {
    const grade = (answer: string) =>
      gradeByCode("multiple_choice", { ...key, correctOption: 0 }, answer);
    expect(grade("0")).toBe(true);
    expect(grade("1")).toBe(false);
    // An empty string is 0 as a number, but it is no choice.
    expect(grade("")).toBeNull();
  });
});

const item = (rubricId: string, points: number, met: boolean): GradedItem => ({
  rubricId,
  criterion: `c-${rubricId}`,
  points,
  met,
  evidence: "first",
});

describe("rubric", () => {
  const rubric = [
    { id: "r1", criterion: "c1", points: 1 },
    { id: "r2", criterion: "c2", points: 3 },
  ];

  test("the score is the share of the points", () => {
    expect(scoreItems([item("a", 1, true), item("b", 3, false)])).toBe(0.25);
    expect(scoreItems([item("a", 1, true), item("b", 3, true)])).toBe(1);
    expect(scoreItems([])).toBe(0);
  });

  test("marks are joined in rubric order, and none may be missing", () => {
    const marks = [
      { rubricId: "r2", met: false, evidence: "e2" },
      { rubricId: "r1", met: true, evidence: "e1" },
    ];
    expect(toGradedItems(rubric, marks)).toEqual([
      { rubricId: "r1", criterion: "c1", points: 1, met: true, evidence: "e1" },
      { rubricId: "r2", criterion: "c2", points: 3, met: false, evidence: "e2" },
    ]);
    expect(() => toGradedItems(rubric, marks.slice(1))).toThrow('"r2"');
  });
});

describe("settleDispute", () => {
  const answer = "Since $M$ is\n  closed, the limit is in $M$.";
  const settle = (met: boolean, quote: string | null, first = false) =>
    settleDispute(
      [item("r1", 1, first)],
      [{ rubricId: "r1", met, evidence: "second", quote }],
      answer,
    );

  test("changes a mark when the quote is in the answer", () => {
    const { items, changed } = settle(true, "M is closed");
    expect(changed).toBe(true);
    expect(items[0]).toMatchObject({ met: true, evidence: "second" });
  });

  test("can also take a mark away", () => {
    expect(settle(false, "the limit", true).items[0].met).toBe(false);
  });

  test.each([null, "", "M", "M is complete"])(
    "keeps the first mark without a real quote: %j",
    (quote) => {
      const { items, changed } = settle(true, quote);
      expect(changed).toBe(false);
      expect(items[0]).toMatchObject({ met: false, evidence: "first" });
    },
  );

  test("is unchanged when both grades agree", () => {
    expect(settle(false, "M is closed").changed).toBe(false);
  });
});

test("every kind except multiple choice can be reopened", () => {
  expect(canReopen("formula")).toBe(true);
  expect(canReopen("short_answer")).toBe(true);
  expect(canReopen("proof")).toBe(true);
  expect(canReopen("numeric")).toBe(true);
  expect(canReopen("multiple_choice")).toBe(false);
});

test("the solution opens after a pass or two serious misses", () => {
  const miss = { score: 0.5, blank: false };
  const blank = { score: 0, blank: true };
  expect(canOpenSolution([])).toBe(false);
  expect(canOpenSolution([miss])).toBe(false);
  expect(canOpenSolution([miss, blank, blank])).toBe(false);
  expect(canOpenSolution([miss, miss])).toBe(true);
  expect(canOpenSolution([{ score: 0.8, blank: false }])).toBe(true);
});

test("the newer progress wins, and the page wins a tie", () => {
  const at = (revision: number) => ({ ...NO_PROGRESS, revision });
  const [page, result] = [at(2), at(2)];
  expect(newerProgress(page, result)).toBe(page);
  expect(newerProgress(at(1), result)).toBe(result);
  expect(newerProgress(page, at(1))).toBe(page);
  expect(newerProgress(undefined, result)).toBe(result);
  expect(newerProgress(undefined, undefined)).toBe(NO_PROGRESS);
});
