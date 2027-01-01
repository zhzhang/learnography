import { getDb } from "../db/client";
import { getDetour, listOrigins } from "../db/queries/detours";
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
import { currentVersions } from "../domain/stuck";
import type { Overrides } from "./lessons";
import { loadSummary, type SessionSummary } from "./session-summary";
import { originHref } from "./stuck";

/** Set for a detour lesson. The learner knows it as a side quest. */
export type DetourView = {
  id: string;
  status: "active" | "passed" | "already_known";
  /** The concepts that wait for it, outermost first. The last one is next. */
  origins: { title: string; href: string }[];
};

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
  detour: DetourView | null;
  /** The streak after a passed side quest. */
  summary: SessionSummary | null;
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
  const [versions, plan, detour] = await Promise.all([
    // Only after the lesson is ready, when the exercises are verified.
    lesson.status === "ready" ? listLessonExercises(db, lesson.id) : [],
    listLessonSummaries(db, LEARNER_ID, lesson.conceptId),
    lesson.kind === "detour"
      ? getDetour(db, LEARNER_ID, { lessonId: lesson.id })
      : null,
  ]);
  const progress = await getProgress(
    db,
    LEARNER_ID,
    versions.map(({ id }) => id),
    now(),
  );
  const origins = detour ? await listOrigins(db, LEARNER_ID, detour) : [];
  return {
    sessionId: session.id,
    lessonId: lesson.id,
    concept,
    objective: lesson.objective,
    status: lesson.status,
    cards: lesson.cards,
    exercises: currentVersions(versions, progress),
    progress,
    currentStep: session.currentStep,
    completed: session.completedAt !== null,
    hasNext: plan.some(({ id, completed }) => !completed && id !== lesson.id),
    detour: detour && {
      id: detour.id,
      status: detour.status,
      origins: origins.map((origin) => ({
        title: origin.title,
        href: originHref(origin),
      })),
    },
    summary:
      detour?.status === "passed"
        ? await loadSummary(
            db,
            { lesson, localDate: session.localDate },
            now(),
          )
        : null,
  };
}
