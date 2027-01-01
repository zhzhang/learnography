import { getDb } from "../db/client";
import { type ActiveGoal, listActiveGoals } from "../db/queries/graph";
import { getLearner } from "../db/queries/lessons";
import {
  getXpTotal,
  listCandidates,
  listOpenSessions,
  listPracticeReturns,
  listReviewCards,
  listStreakDays,
  type OpenSessionRow,
} from "../db/queries/motivation";
import { LEARNER_ID } from "../domain/constants";
import {
  type ConceptCandidate,
  needsPractice,
  pickConcept,
  pickPracticeReturn,
  pickSession,
} from "../domain/continue";
import { learningDay } from "../domain/day";
import { type LessonStatus, stepAt } from "../domain/lesson";
import { availableCards } from "../domain/review";
import { type StreakView, viewStreak } from "../domain/streak";
import { clock, type Overrides } from "./lessons";

/** What the Continue button opens. */
export type ContinueTarget =
  | {
      kind: "lesson";
      href: string;
      title: string;
      objective: string;
      isSideQuest: boolean;
      place: string;
    }
  /** The next lesson of a concept. It opens with a Server Action. */
  | { kind: "start"; conceptId: string; title: string; planned: boolean }
  /** The lessons are done, but the concept is not mastered. */
  | { kind: "practice"; href: string; title: string; returning: boolean }
  | { kind: "review" };

export type HomeView = {
  target: ContinueTarget | null;
  streak: StreakView;
  xp: number;
  /** Cards that are due, and all that can be reviewed today. */
  review: { due: number; available: number };
  goals: ActiveGoal[];
};

function describePlace(
  step: number,
  cards: { title: string }[] | undefined,
  status: LessonStatus,
): string {
  if (!cards) {
    return status === "failed"
      ? "The lesson needs a retry"
      : "The lesson is being written";
  }
  const current = stepAt(step, cards.length);
  switch (current.kind) {
    case "hook":
      return "At the start";
    case "card":
      return `Card ${current.card + 1} of ${cards.length}`;
    case "checks":
      return `Quick check after card ${current.card + 1} of ${cards.length}`;
    case "core":
      return "At the core exercise";
    case "recap":
      return "At the recap";
  }
}

function resume(session: OpenSessionRow): ContinueTarget {
  const { id, lesson, concept, currentStep, detour } = session;
  if (!lesson || !concept) {
    return { kind: "review" };
  }
  return {
    kind: "lesson",
    href: `/learn/${id}`,
    title: concept.title,
    objective: lesson.objective,
    isSideQuest: detour !== null,
    place: describePlace(currentStep, lesson.cards?.cards, lesson.status),
  };
}

const goOn = (
  concept: ConceptCandidate & { conceptId: string; title: string },
): ContinueTarget =>
  needsPractice(concept)
    ? {
        kind: "practice",
        href: `/concepts/${concept.conceptId}#practice`,
        title: concept.title,
        returning: false,
      }
    : {
        kind: "start",
        conceptId: concept.conceptId,
        title: concept.title,
        planned: concept.lessonsPlanned > 0,
      };

export async function loadHome({
  db = getDb(),
  now = clock,
}: Overrides = {}): Promise<HomeView> {
  const [{ timezone }, days, xp, cards, sessions, returns, candidates, goals] =
    await Promise.all([
      getLearner(db, LEARNER_ID),
      listStreakDays(db, LEARNER_ID),
      getXpTotal(db, LEARNER_ID),
      listReviewCards(db, LEARNER_ID),
      listOpenSessions(db, LEARNER_ID),
      listPracticeReturns(db, LEARNER_ID),
      listCandidates(db, LEARNER_ID),
      listActiveGoals(db, LEARNER_ID),
    ]);
  const time = now();
  const { cards: open, due } = availableCards(cards, time, timezone);
  const session = pickSession(sessions, open.length > 0);
  const practice = pickPracticeReturn(returns, session);
  const concept = pickConcept(candidates);
  return {
    target: practice
      ? {
          kind: "practice",
          href: `/concepts/${practice.conceptId}#exercise-${practice.exerciseId}`,
          title: practice.title,
          returning: true,
        }
      : session
        ? resume(session)
        : concept
          ? goOn(concept)
          : due > 0
            ? { kind: "review" }
            : null,
    streak: viewStreak(days, learningDay(time, timezone)),
    xp,
    review: { due, available: open.length },
    goals,
  };
}
