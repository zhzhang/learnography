import { type Db, getDb } from "../db/client";
import { withLearnerLock } from "../db/queries/detours";
import { listReviewExercises } from "../db/queries/exercises";
import {
  completeSession,
  getLearner,
  listCoreLessons,
  updateStep,
} from "../db/queries/lessons";
import {
  getReviewSession,
  listReviewCards,
  openReviewSession,
  recordActiveDay,
  type ReviewCard,
  saveReviewCard,
} from "../db/queries/motivation";
import { LEARNER_ID } from "../domain/constants";
import { learningDay } from "../domain/day";
import {
  availableCards,
  planReview,
  rateCard,
  type ReviewGrade,
} from "../domain/review";
import { InputError } from "./exercises";
import { clock, type Overrides } from "./lessons";

/** Opens the review session, or the one that the learner left. */
export async function startReview({
  db = getDb(),
  now = clock,
}: Overrides = {}): Promise<string> {
  const openedAt = now();
  const { timezone } = await getLearner(db, LEARNER_ID);
  return withLearnerLock(db, LEARNER_ID, async (tx) => {
    const cards = await listReviewCards(tx, LEARNER_ID);
    if (availableCards(cards, openedAt, timezone).cards.length === 0) {
      throw new InputError("There is nothing to review today.");
    }
    return openReviewSession(tx, {
      learnerId: LEARNER_ID,
      now: openedAt,
      localDate: learningDay(openedAt, timezone),
    });
  });
}

/** One question. It has no solution, which the browser asks for later. */
export type ReviewItem = {
  conceptId: string;
  title: string;
  /** The version of the card, so that a double submit rates it once. */
  reps: number;
  exercise: { id: string; prompt: string; options: string[] | null } | null;
  /** Set when the concept has no short exercise. */
  recap: string | null;
};

export type ReviewView = {
  sessionId: string;
  completed: boolean;
  /** How many cards are done, and how many the session has. */
  done: number;
  total: number;
  item: ReviewItem | null;
};

async function readItem(
  db: Db,
  { conceptId, title, card }: ReviewCard,
): Promise<ReviewItem> {
  const exercises = await listReviewExercises(db, LEARNER_ID, conceptId);
  // Another one each time. It stays the same after a reload.
  const exercise = exercises[card.reps % exercises.length];
  const item = { conceptId, title, reps: card.reps };
  if (exercise) {
    const { id, prompt, options } = exercise;
    return { ...item, exercise: { id, prompt, options }, recap: null };
  }
  const plan = await listCoreLessons(db, conceptId);
  const recaps = plan.flatMap(({ cards }) => (cards ? [cards.recap] : []));
  return { ...item, exercise: null, recap: recaps.join("\n\n") || null };
}

export async function loadReviewView(
  sessionId: string,
  { db = getDb(), now = clock }: Overrides = {},
): Promise<ReviewView | null> {
  const [session, cards, { timezone }] = await Promise.all([
    getReviewSession(db, LEARNER_ID, sessionId),
    listReviewCards(db, LEARNER_ID),
    getLearner(db, LEARNER_ID),
  ]);
  if (!session) {
    return null;
  }
  const { currentStep: done, completedAt } = session;
  const completed = completedAt !== null;
  const { next, total } = planReview(cards, done, now(), timezone);
  return {
    sessionId,
    completed,
    done,
    total,
    item: next && !completed ? await readItem(db, next) : null,
  };
}

/**
 * Saves how well the learner remembered a concept, and completes the session
 * after its last card. A rating of an older version of the card changes nothing.
 * Returns whether the session is complete.
 */
export async function rateReview(
  input: {
    sessionId: string;
    conceptId: string;
    reps: number;
    grade: ReviewGrade;
  },
  { db = getDb(), now = clock }: Overrides = {},
): Promise<boolean> {
  const ratedAt = now();
  const { timezone } = await getLearner(db, LEARNER_ID);
  return withLearnerLock(db, LEARNER_ID, async (tx) => {
    const session = await getReviewSession(tx, LEARNER_ID, input.sessionId);
    if (!session) {
      throw new InputError("This review no longer exists.");
    }
    if (session.completedAt) {
      return true;
    }
    const cards = await listReviewCards(tx, LEARNER_ID);
    const rated = cards.find(({ conceptId }) => conceptId === input.conceptId);
    if (!rated || rated.card.reps !== input.reps) {
      return false;
    }
    rated.card = await rateCard(rated.card, input.grade, ratedAt);
    await saveReviewCard(tx, LEARNER_ID, rated.conceptId, rated.card);

    const step = session.currentStep + 1;
    await updateStep(tx, session.id, step, ratedAt);
    if (planReview(cards, step, ratedAt, timezone).next) {
      return false;
    }
    const today = learningDay(ratedAt, timezone);
    await completeSession(tx, session.id, ratedAt, today);
    await recordActiveDay(tx, LEARNER_ID, today);
    return true;
  });
}
