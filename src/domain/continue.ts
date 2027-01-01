import type { LearnerConceptState } from "./constants";

/** A learning session that is not complete. */
export type OpenSession = {
  kind: "lesson" | "review";
  /** The status of the detour that the lesson belongs to, if any. */
  detour: "active" | "passed" | "already_known" | null;
  /** An exercise of the lesson waits for a detour. */
  waits: boolean;
  lastActiveAt: Date;
};

/**
 * The session that the learner left last. A detour that is over leaves its
 * session open, and a lesson that waits for a detour resumes in the detour.
 */
export function pickSession<S extends OpenSession>(
  sessions: S[],
  canReview: boolean,
): S | null {
  return newest(
    sessions.filter(({ kind, detour, waits }) =>
      kind === "review"
        ? canReview
        : !waits && (detour === null || detour === "active"),
    ),
  );
}

export type ConceptCandidate = {
  state: LearnerConceptState;
  lessonsPlanned: number;
  lessonsDone: number;
  /** The latest of its sessions and its goal. */
  lastActiveAt: Date;
};

/**
 * The concept to go on with when no session is open. Without a lesson left, it
 * still needs practice before it is mastered.
 */
export const pickConcept = <C extends ConceptCandidate>(
  concepts: C[],
): C | null =>
  newest(
    concepts.filter(
      ({ state }) => state !== "known" && state !== "mastered",
    ),
  );

export const needsPractice = ({
  lessonsPlanned,
  lessonsDone,
}: ConceptCandidate): boolean =>
  lessonsPlanned > 0 && lessonsDone >= lessonsPlanned;

/** A practice exercise whose side quest is over and that is not passed yet. */
export type PracticeReturn = {
  conceptId: string;
  title: string;
  /** The version the learner should answer now. */
  exerciseId: string;
  lastActiveAt: Date;
};

/**
 * The practice exercise to return to, when it is later than the open session.
 * A side quest from "Add exercises" has no lesson session of its own.
 */
export function pickPracticeReturn<R extends PracticeReturn>(
  returns: R[],
  session: { lastActiveAt: Date } | null,
): R | null {
  const latest = newest(returns);
  if (!latest) {
    return null;
  }
  if (session && session.lastActiveAt >= latest.lastActiveAt) {
    return null;
  }
  return latest;
}

const newest = <T extends { lastActiveAt: Date }>(items: T[]): T | null =>
  items.reduce<T | null>(
    (best, item) =>
      best && best.lastActiveAt >= item.lastActiveAt ? best : item,
    null,
  );
