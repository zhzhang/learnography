import { getDb } from "../db/client";
import {
  type ExerciseView,
  getProgress,
  listLessonExercises,
} from "../db/queries/exercises";
import {
  getLessonSession,
  listLessonSummaries,
  refreshLessonStatus,
} from "../db/queries/lessons";
import { LEARNER_ID } from "../domain/constants";
import type { ExerciseProgress } from "../domain/grading";
import {
  isRunning,
  type LessonStatus,
  type StoredCards,
} from "../domain/lesson";
import type { Overrides } from "./lessons";

/** Everything the lesson player gets. It has no answer key and no rubric. */
export type LessonView = {
  sessionId: string;
  lessonId: string;
  concept: { id: string; title: string };
  objective: string;
  status: LessonStatus;
  cards: StoredCards | null;
  exercises: ExerciseView[];
  progress: Record<string, ExerciseProgress>;
  currentStep: number;
  completed: boolean;
  /** Whether the concept has another lesson to do. */
  hasNext: boolean;
};

export async function loadLessonView(
  sessionId: string,
  { db = getDb(), now = () => new Date() }: Overrides = {},
): Promise<LessonView | null> {
  let session = await getLessonSession(db, LEARNER_ID, sessionId);
  if (session && isRunning(session.lesson.status)) {
    await refreshLessonStatus(db, session.lesson.id, now());
    session = await getLessonSession(db, LEARNER_ID, sessionId);
  }
  if (!session) {
    return null;
  }
  const { lesson, concept } = session;
  const [exercises, plan] = await Promise.all([
    // Only after the lesson is ready, when the exercises are verified.
    lesson.status === "ready" ? listLessonExercises(db, lesson.id) : [],
    listLessonSummaries(db, LEARNER_ID, lesson.conceptId),
  ]);
  const progress = await getProgress(
    db,
    LEARNER_ID,
    exercises.map(({ id }) => id),
  );
  return {
    sessionId: session.id,
    lessonId: lesson.id,
    concept,
    objective: lesson.objective,
    status: lesson.status,
    cards: lesson.cards,
    exercises,
    progress,
    currentStep: session.currentStep,
    completed: session.completedAt !== null,
    hasNext: plan.some(({ id, completed }) => !completed && id !== lesson.id),
  };
}
