import {
  DefaultScheduler,
  type DefaultSchedulerCard,
  Rating,
} from "ts-fsrs";
import { learningDay } from "./day";

export const REVIEW_GRADES = ["again", "hard", "good", "easy"] as const;
export type ReviewGrade = (typeof REVIEW_GRADES)[number];

const RATINGS = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
/** About two minutes. */
const MAX_CARDS = 5;
/** A session with fewer due cards takes the next ones early. */
const MIN_CARDS = 3;

export type FsrsCard = DefaultSchedulerCard;
/** How JSON stores the card. */
export type StoredFsrsCard = Omit<FsrsCard, "dueAt" | "lastReviewAt"> & {
  dueAt: string;
  lastReviewAt: string | null;
};

// Without steps of minutes, because a card comes up at most once a day. Without
// fuzz, so that the same history always gives the same date.
const scheduler = DefaultScheduler({
  enableShortTerm: false,
  enableFuzz: false,
});

export const toStoredCard = (card: FsrsCard): StoredFsrsCard => ({
  ...card,
  dueAt: card.dueAt.toISOString(),
  lastReviewAt: card.lastReviewAt?.toISOString() ?? null,
});

export const fromStoredCard = (card: StoredFsrsCard): FsrsCard => ({
  ...card,
  dueAt: new Date(card.dueAt),
  lastReviewAt: card.lastReviewAt === null ? null : new Date(card.lastReviewAt),
});

export async function rateCard(
  card: FsrsCard,
  grade: ReviewGrade,
  now: Date,
): Promise<FsrsCard> {
  const { card: next } = (await scheduler).review({
    card,
    grade: RATINGS[grade],
    now,
  });
  // For a forgotten card, the interval can be a few minutes.
  const tomorrow = new Date(now.getTime() + DAY_MS);
  return next.dueAt < tomorrow ? { ...next, dueAt: tomorrow } : next;
}

/**
 * The card of a concept that was just mastered. Mastery is its first review, so
 * it is not due on the same day.
 */
export async function firstCard(
  conceptId: string,
  now: Date,
): Promise<FsrsCard> {
  const card = (await scheduler).newCard({ now, cardId: conceptId });
  return rateCard(card, "good", now);
}

type Scheduled = { card: FsrsCard };

/** The cards that were not reviewed on this learning day, and which are due. */
export function availableCards<C extends Scheduled>(
  cards: C[],
  now: Date,
  timezone: string,
): { cards: C[]; due: number } {
  const today = learningDay(now, timezone);
  const available = cards
    .filter(
      ({ card: { lastReviewAt } }) =>
        lastReviewAt === null || learningDay(lastReviewAt, timezone) < today,
    )
    .sort((a, b) => a.card.dueAt.getTime() - b.card.dueAt.getTime());
  return {
    cards: available,
    due: available.filter(
      ({ card }) => learningDay(card.dueAt, timezone) <= today,
    ).length,
  };
}

/**
 * What is left of a session after `step` reviews. It is computed from the cards,
 * so a session continues after a reload and on another day.
 */
export function planReview<C extends Scheduled>(
  cards: C[],
  step: number,
  now: Date,
  timezone: string,
): { next: C | null; total: number } {
  const available = availableCards(cards, now, timezone);
  const total = Math.min(
    MAX_CARDS,
    Math.max(
      step + available.due,
      Math.min(MIN_CARDS, step + available.cards.length),
    ),
  );
  return { next: step < total ? available.cards[0] : null, total };
}
