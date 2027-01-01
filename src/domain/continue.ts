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

/** The concept whose next lesson to start when no session is open. */
export const pickConcept = <C extends ConceptCandidate>(
  concepts: C[],
): C | null =>
  newest(
    concepts.filter(
      ({ state, lessonsPlanned, lessonsDone }) =>
        state !== "known" &&
        state !== "mastered" &&
        (lessonsPlanned === 0 || lessonsDone < lessonsPlanned),
    ),
  );

const newest = <T extends { lastActiveAt: Date }>(items: T[]): T | null =>
  items.reduce<T | null>(
    (best, item) =>
      best && best.lastActiveAt >= item.lastActiveAt ? best : item,
    null,
  );
