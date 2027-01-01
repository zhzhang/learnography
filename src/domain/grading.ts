import type { AnswerKey, RubricItem } from "../llm/tasks/shared";
import type { ExerciseKind } from "./constants";
import type { HelpView } from "./stuck";

/** The same bar as mastery. */
export const PASS_SCORE = 0.8;

/** Misses before the learner may open the solution without passing. */
const MISSES_BEFORE_SOLUTION = 2;

export type CodeGradedKind = Extract<
  ExerciseKind,
  "multiple_choice" | "numeric"
>;

export const isCodeGraded = (kind: ExerciseKind): kind is CodeGradedKind =>
  kind === "multiple_choice" || kind === "numeric";

export type GradedItem = {
  rubricId: string;
  criterion: string;
  points: number;
  met: boolean;
  evidence: string;
};

/** Multiple choice stays a single choice. Every other kind can be reopened. */
export const canReopen = (kind: ExerciseKind): boolean =>
  kind !== "multiple_choice";

/** What `attempts.feedback` stores. It has all that the browser may see. */
export type AttemptFeedback = {
  feedback: string;
  /** Empty when code graded the answer. */
  items: GradedItem[];
  blank: boolean;
  /** Set once the learner has disputed the grade. */
  dispute: {
    changed: boolean;
    originalScore: number;
    originalItems: GradedItem[];
  } | null;
  /**
   * The graded attempt this row reopens. Null on a first try or a new try after
   * help. Older rows may omit it.
   */
  revises?: string | null;
};

/**
 * True when Typst source has no content: only spaces, comments, empty formulas
 * or punctuation. Such source can compile, so the editor does not stop it.
 */
export function isBlankAnswer(source: string): boolean {
  const content = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    // Typst does not read the slashes of a URL as a comment.
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/[$~]/g, "");
  return !/[\p{L}\p{N}\p{S}]/u.test(content);
}

/** Reads a decimal or a fraction such as "-2/3". Returns null for other text. */
export function parseNumber(text: string): number | null {
  const number = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
  const match = new RegExp(`^(${number})(?:\\s*/\\s*(${number}))?$`, "i").exec(
    text.trim().replace(/\u2212/g, "-"),
  );
  if (!match) {
    return null;
  }
  const value = Number(match[1]) / (match[2] === undefined ? 1 : Number(match[2]));
  return Number.isFinite(value) ? value : null;
}

/** Allows for floating-point error, so that 0.3 matches 0.1 + 0.2. */
export function isWithin(
  value: number,
  expected: number,
  tolerance: number,
): boolean {
  const rounding = 1e-9 * Math.max(1, Math.abs(expected));
  return Math.abs(value - expected) <= tolerance + rounding;
}

/** Grades multiple choice and numeric answers. Null means unreadable input. */
export function gradeByCode(
  kind: CodeGradedKind,
  key: AnswerKey,
  answer: string,
): boolean | null {
  if (kind === "multiple_choice") {
    return /^\d+$/.test(answer) ? Number(answer) === key.correctOption : null;
  }
  const value = parseNumber(answer);
  return value === null || key.numericValue === null
    ? null
    : isWithin(value, key.numericValue, key.tolerance ?? 0);
}

/** The share of the points, from 0 to 1. */
export function scoreItems(items: { points: number; met: boolean }[]): number {
  const total = items.reduce((sum, { points }) => sum + points, 0);
  const earned = items.reduce((sum, i) => sum + (i.met ? i.points : 0), 0);
  return total === 0 ? 0 : earned / total;
}

type Mark = { rubricId: string; met: boolean; evidence: string };

/** Joins the grader's marks with the rubric, in rubric order. */
export function toGradedItems(rubric: RubricItem[], marks: Mark[]): GradedItem[] {
  return rubric.map(({ id, criterion, points }) => {
    const mark = marks.find(({ rubricId }) => rubricId === id);
    if (!mark) {
      throw new Error(`The grade has no mark for rubric item "${id}".`);
    }
    const { met, evidence } = mark;
    return { rubricId: id, criterion, points, met, evidence };
  });
}

/** A shorter quote, such as "x", proves nothing. */
const MIN_QUOTE_LENGTH = 3;

/** Ignores spacing and delimiters, which models often change when they quote. */
const comparable = (text: string) => text.replace(/[\s$`]/g, "");

/**
 * Settles a dispute item by item. The second grade replaces a mark only when it
 * quotes the part of the answer that proves it. Without a real quote, the first
 * mark is the better-supported one and stays.
 */
export function settleDispute(
  first: GradedItem[],
  second: (Mark & { quote: string | null })[],
  answer: string,
): { items: GradedItem[]; changed: boolean } {
  const source = comparable(answer);
  let changed = false;
  const items = first.map((item) => {
    const other = second.find(({ rubricId }) => rubricId === item.rubricId);
    const quote = comparable(other?.quote ?? "");
    if (
      !other ||
      other.met === item.met ||
      quote.length < MIN_QUOTE_LENGTH ||
      !source.includes(quote)
    ) {
      return item;
    }
    changed = true;
    return { ...item, met: other.met, evidence: other.evidence };
  });
  return { items, changed };
}

/** Blank answers do not count, so they cannot open the solution. */
export function canOpenSolution(
  attempts: { score: number; blank: boolean }[],
): boolean {
  const serious = attempts.filter(({ blank }) => !blank);
  return (
    serious.some(({ score }) => score >= PASS_SCORE) ||
    serious.length >= MISSES_BEFORE_SOLUTION
  );
}

/** A graded attempt. Its rubric items may be shown, because it is graded. */
export type AttemptView = {
  id: string;
  answer: string;
  score: number;
  passed: boolean;
  feedback: string;
  items: GradedItem[];
  dispute: "available" | "changed" | "kept" | null;
};

export type ExerciseProgress = {
  attempts: number;
  passed: boolean;
  /** The browser may ask for the worked solution. */
  canOpenSolution: boolean;
  latest: AttemptView | null;
  /** What the app offers when the learner is stuck. */
  help: HelpView | null;
  /** The newest row of the history. The browser sends it back, so that the server notices a double submit or a stale tab. */
  seen: string | null;
  /** Grows with every change to the history. */
  revision: number;
};

export const NO_PROGRESS: ExerciseProgress = {
  attempts: 0,
  passed: false,
  canOpenSolution: false,
  latest: null,
  help: null,
  seen: null,
  revision: 0,
};

/** The result of an action can be newer than the page data, or older. */
export const newerProgress = (
  page: ExerciseProgress = NO_PROGRESS,
  result: ExerciseProgress = NO_PROGRESS,
): ExerciseProgress => (result.revision > page.revision ? result : page);
