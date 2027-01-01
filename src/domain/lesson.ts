import type { LessonCards } from "../llm/tasks/write-cards";

/**
 * A generation has failed when one model call takes longer than this. Every call
 * restarts the clock, also the second call of a task whose output was rejected.
 */
export const STALL_MS = 3 * 60_000;

export type LessonStatus =
  | "planned"
  | "generating"
  | "cards_ready"
  | "ready"
  | "failed";

/** While one of these is set, a background job should be running. */
export const RUNNING_STATUSES = ["generating", "cards_ready"] as const;

export const isRunning = (status: LessonStatus): boolean =>
  (RUNNING_STATUSES as readonly LessonStatus[]).includes(status);

/** The verifier reads the hook, the cards and the recap as one list. */
export type Section = { title: string; body: string };

/** `section` is an index into `toSections`. */
export type Correction = { section: number; problem: string };

export type StoredCards = LessonCards & { corrections: Correction[] };

export function toSections({ hook, cards, recap }: LessonCards): Section[] {
  return [
    { title: "Why this matters", body: hook },
    ...cards,
    { title: "Recap", body: recap },
  ];
}

export function applyCorrections(
  lesson: StoredCards,
  errors: { card: number; problem: string; replacement: string }[],
): StoredCards {
  const sections = toSections(lesson);
  for (const { card, replacement } of errors) {
    sections[card] = { ...sections[card], body: replacement };
  }
  return {
    ...lesson,
    hook: sections[0].body,
    cards: sections.slice(1, -1),
    recap: sections[sections.length - 1].body,
    corrections: [
      ...lesson.corrections,
      ...errors.map(({ card, problem }) => ({ section: card, problem })),
    ],
  };
}

export type LessonStep =
  | { kind: "hook" }
  | { kind: "card"; card: number }
  | { kind: "checks"; card: number }
  | { kind: "core" }
  | { kind: "recap" };

/**
 * A session stores its step as a number. Every card is followed by a slot for
 * quick checks, also when there are none, so that a number means the same step
 * before and after the exercises arrive.
 */
export function stepAt(step: number, cardCount: number): LessonStep {
  if (step <= 0) {
    return { kind: "hook" };
  }
  if (step <= 2 * cardCount) {
    const card = Math.floor((step - 1) / 2);
    return { kind: step % 2 === 1 ? "card" : "checks", card };
  }
  return { kind: step === coreStep(cardCount) ? "core" : "recap" };
}

export const coreStep = (cardCount: number): number => 2 * cardCount + 1;
export const lastStep = (cardCount: number): number => 2 * cardCount + 2;

/** The step of a section, so that a correction can link to it. */
export function stepOfSection(section: number, cardCount: number): number {
  return section > cardCount ? lastStep(cardCount) : Math.max(2 * section - 1, 0);
}

/**
 * The next or previous step that has something to show. `checkCards` lists the
 * cards that have a quick check.
 */
export function moveStep(
  from: number,
  direction: 1 | -1,
  cardCount: number,
  checkCards: number[],
): number {
  let step = from;
  for (;;) {
    step += direction;
    if (step <= 0) {
      return 0;
    }
    if (step >= lastStep(cardCount)) {
      return lastStep(cardCount);
    }
    const target = stepAt(step, cardCount);
    if (target.kind !== "checks" || checkCards.includes(target.card)) {
      return step;
    }
  }
}

/** Two or three quick checks fit between the cards. */
export const quickCheckCount = (cardCount: number): number =>
  cardCount > 3 ? 3 : 2;
