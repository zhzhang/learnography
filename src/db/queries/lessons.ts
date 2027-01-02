import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import {
  type LessonStatus,
  RUNNING_STATUSES,
  STALL_MS,
  type StoredCards,
} from "../../domain/lesson";
import { rewriteStillWorking } from "../../domain/tutor";
import type { Exercise } from "../../llm/tasks/write-exercises";
import type { Db, Transaction } from "../client";
import {
  concepts,
  exercises,
  learnerConcepts,
  learners,
  learningSessions,
  lessons,
} from "../schema";
import { toExerciseRow } from "./exercises";

export type Lesson = typeof lessons.$inferSelect;

/** One run of the generation. `startedAt` proves that it is still the latest. */
export type LessonJob = { lesson: Lesson; startedAt: Date };

/** Every lesson, oldest first. */
export function listLessons(db: Db | Transaction): Promise<Lesson[]> {
  return db
    .select()
    .from(lessons)
    .orderBy(asc(lessons.createdAt), asc(lessons.id));
}

/** The core lessons of a concept, in order. */
export function listCoreLessons(db: Db, conceptId: string): Promise<Lesson[]> {
  return db
    .select()
    .from(lessons)
    .where(and(eq(lessons.conceptId, conceptId), eq(lessons.kind, "core")))
    .orderBy(asc(lessons.position));
}

/** Saves the plan, unless a parallel request saved one first. */
export function insertPlan(
  db: Db,
  conceptId: string,
  objectives: string[],
): Promise<void> {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: concepts.id })
      .from(concepts)
      .where(eq(concepts.id, conceptId))
      .for("update");
    const existing = await tx
      .select({ id: lessons.id })
      .from(lessons)
      .where(and(eq(lessons.conceptId, conceptId), eq(lessons.kind, "core")))
      .limit(1);
    if (existing.length === 0) {
      await tx
        .insert(lessons)
        .values(
          objectives.map((objective, position) => ({
            conceptId,
            position,
            objective,
          })),
        );
    }
  });
}

export type LessonSummary = {
  id: string;
  objective: string;
  completed: boolean;
  /** The latest session, if the learner opened the lesson. */
  sessionId: string | null;
};

/** The plan of a concept as the learner sees it. */
export async function listLessonSummaries(
  db: Db | Transaction,
  learnerId: string,
  conceptId: string,
): Promise<LessonSummary[]> {
  const rows = await db
    .select({
      id: lessons.id,
      objective: lessons.objective,
      sessionId: learningSessions.id,
      completedAt: learningSessions.completedAt,
    })
    .from(lessons)
    .leftJoin(
      learningSessions,
      and(
        eq(learningSessions.lessonId, lessons.id),
        eq(learningSessions.learnerId, learnerId),
      ),
    )
    .where(and(eq(lessons.conceptId, conceptId), eq(lessons.kind, "core")))
    .orderBy(asc(lessons.position), desc(learningSessions.startedAt));
  const summaries = new Map<string, LessonSummary>();
  for (const { id, objective, sessionId, completedAt } of rows) {
    const summary = summaries.get(id) ?? {
      id,
      objective,
      completed: false,
      sessionId,
    };
    summary.completed ||= completedAt !== null;
    summaries.set(id, summary);
  }
  return [...summaries.values()];
}

export async function getLesson(db: Db, id: string): Promise<Lesson | null> {
  const [lesson] = await db.select().from(lessons).where(eq(lessons.id, id));
  return lesson ?? null;
}

/** Saves cards of a lesson that is already readable. Generation uses its own writes. */
export async function saveReadyCards(
  db: Db,
  id: string,
  cards: StoredCards,
): Promise<boolean> {
  const updated = await db
    .update(lessons)
    .set({ cards })
    .where(
      and(eq(lessons.id, id), inArray(lessons.status, ["cards_ready", "ready"])),
    )
    .returning({ id: lessons.id });
  return updated.length > 0;
}

export async function getLearner(
  db: Db,
  learnerId: string,
): Promise<{ timezone: string; background: string }> {
  const [learner] = await db
    .select({ timezone: learners.timezone, background: learners.background })
    .from(learners)
    .where(eq(learners.id, learnerId));
  if (!learner) {
    throw new Error("The learner does not exist. Apply the seed migration.");
  }
  return learner;
}

const isStalled = (now: Date) =>
  and(
    inArray(lessons.status, [...RUNNING_STATUSES]),
    or(
      isNull(lessons.generationStartedAt),
      lt(lessons.generationStartedAt, new Date(now.getTime() - STALL_MS)),
    ),
  );

/** The running status that fits what is saved so far. */
const runningStatus = sql`case when ${lessons.cards} is null then 'generating'::lesson_status else 'cards_ready'::lesson_status end`;

/** The status, after too long without progress made it "failed". */
export async function refreshLessonStatus(
  db: Db,
  id: string,
  now: Date,
): Promise<LessonStatus | null> {
  await db
    .update(lessons)
    .set({ status: "failed" })
    .where(and(eq(lessons.id, id), isStalled(now)));
  return (await getLesson(db, id))?.status ?? null;
}

/** Marks every stalled generation as failed. */
export async function failStalledLessons(db: Db, now: Date): Promise<void> {
  await db.update(lessons).set({ status: "failed" }).where(isStalled(now));
}

export type TutorRewriteWork = {
  rewriting: boolean;
  remaining: number;
  lessonIds: string[];
};

/**
 * Lessons the tutor is still rewriting. `trackedIds` are lessons from the last
 * approved change, so the FAB stays busy until those lessons are ready.
 */
export async function readTutorRewriteWork(
  db: Db,
  now: Date,
  trackedIds: string[] = [],
): Promise<TutorRewriteWork> {
  await failStalledLessons(db, now);
  const tracked = new Set(trackedIds);
  const working = (await listLessons(db)).filter((lesson) =>
    rewriteStillWorking(
      {
        status: lesson.status,
        pendingRewrite: Boolean(lesson.cards?.pendingRewrite),
      },
      tracked.has(lesson.id),
    ),
  );
  return {
    rewriting: working.length > 0,
    remaining: working.length,
    lessonIds: working.map((lesson) => lesson.id),
  };
}

/**
 * Takes a lesson for generation. Returns null when another request has it or it
 * is ready. A lesson with saved cards continues after them. A prefetch only
 * takes lessons that were never tried.
 */
export async function claimLesson(
  db: Db,
  id: string,
  now: Date,
  { prefetch = false } = {},
): Promise<LessonJob | null> {
  const [lesson] = await db
    .update(lessons)
    .set({ status: runningStatus, generationStartedAt: now })
    .where(
      and(
        eq(lessons.id, id),
        prefetch
          ? eq(lessons.status, "planned")
          : or(inArray(lessons.status, ["planned", "failed"]), isStalled(now)),
      ),
    )
    .returning();
  return lesson ? { lesson, startedAt: now } : null;
}

/**
 * Matches the lesson only while this job is the latest. A slow job that was
 * marked as failed may still finish, unless a retry has replaced it.
 */
const isCurrent = ({ lesson, startedAt }: LessonJob) =>
  and(
    eq(lessons.id, lesson.id),
    eq(lessons.generationStartedAt, startedAt),
    or(
      inArray(lessons.status, [...RUNNING_STATUSES]),
      eq(lessons.status, "failed"),
    ),
  );

/**
 * Restarts the clock of `STALL_MS`, and saves the cards when they are new. Returns null
 * when a retry has replaced the job.
 */
export async function touchLesson(
  db: Db,
  job: LessonJob,
  now: Date,
  cards?: StoredCards,
): Promise<LessonJob | null> {
  const [lesson] = await db
    .update(lessons)
    .set({
      generationStartedAt: now,
      ...(cards
        ? { cards, status: "cards_ready" as const }
        : { status: runningStatus }),
    })
    .where(isCurrent(job))
    .returning();
  return lesson ? { lesson, startedAt: now } : null;
}

export async function failLesson(db: Db, job: LessonJob): Promise<void> {
  await db.update(lessons).set({ status: "failed" }).where(isCurrent(job));
}

/** Makes the lesson ready, with its corrected cards and verified exercises. */
export function finishLesson(
  db: Db,
  job: LessonJob,
  cards: StoredCards,
  written: Exercise[],
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(lessons)
      .set({ status: "ready", cards })
      .where(isCurrent(job))
      .returning({ id: lessons.id });
    if (updated.length === 0) {
      return false;
    }
    await tx.insert(exercises).values(
      written.map((exercise) => ({
        ...toExerciseRow(exercise),
        conceptId: job.lesson.conceptId,
        lessonId: job.lesson.id,
        source:
          exercise.afterCard === null
            ? ("core" as const)
            : ("quick_check" as const),
      })),
    );
    return true;
  });
}

/** A concept that was not started is now being learned. */
export async function markLearning(
  db: Db | Transaction,
  learnerId: string,
  conceptId: string,
): Promise<void> {
  await db
    .insert(learnerConcepts)
    .values({ learnerId, conceptId, state: "learning" })
    .onConflictDoUpdate({
      target: [learnerConcepts.learnerId, learnerConcepts.conceptId],
      set: { state: "learning" },
      setWhere: eq(learnerConcepts.state, "unknown"),
    });
}

/** Opens the unfinished session of a lesson, or starts one. */
export function openSession(
  db: Db | Transaction,
  input: { learnerId: string; lesson: Lesson; now: Date; localDate: string },
): Promise<string> {
  const { learnerId, lesson, now, localDate } = input;
  return db.transaction(async (tx) => {
    // A double click must not start two sessions.
    await tx
      .select({ id: lessons.id })
      .from(lessons)
      .where(eq(lessons.id, lesson.id))
      .for("update");
    const open = await touchSession(tx, learnerId, lesson.id, now);
    if (open) {
      return open;
    }
    await markLearning(tx, learnerId, lesson.conceptId);
    const [session] = await tx
      .insert(learningSessions)
      .values({
        learnerId,
        kind: "lesson",
        lessonId: lesson.id,
        lastActiveAt: now,
        localDate,
      })
      .returning({ id: learningSessions.id });
    return session.id;
  });
}

/** Notes that the learner works on a lesson. Returns its open session, if any. */
export async function touchSession(
  db: Db | Transaction,
  learnerId: string,
  lessonId: string,
  now: Date,
): Promise<string | null> {
  const [open] = await db
    .update(learningSessions)
    .set({ lastActiveAt: now })
    .where(
      and(
        eq(learningSessions.learnerId, learnerId),
        eq(learningSessions.lessonId, lessonId),
        isNull(learningSessions.completedAt),
      ),
    )
    .returning({ id: learningSessions.id });
  return open?.id ?? null;
}

export type LessonSession = {
  id: string;
  currentStep: number;
  completedAt: Date | null;
  localDate: string;
  lesson: Lesson;
  concept: { id: string; title: string };
};

export async function getLessonSession(
  db: Db,
  learnerId: string,
  id: string,
): Promise<LessonSession | null> {
  const [row] = await db
    .select({
      id: learningSessions.id,
      currentStep: learningSessions.currentStep,
      completedAt: learningSessions.completedAt,
      localDate: learningSessions.localDate,
      lesson: lessons,
      concept: { id: concepts.id, title: concepts.title },
    })
    .from(learningSessions)
    .innerJoin(lessons, eq(lessons.id, learningSessions.lessonId))
    .innerJoin(concepts, eq(concepts.id, lessons.conceptId))
    .where(
      and(eq(learningSessions.id, id), eq(learningSessions.learnerId, learnerId)),
    );
  return row ?? null;
}

/** Saves the step. A completed session keeps its last step. */
export async function updateStep(
  db: Db | Transaction,
  id: string,
  currentStep: number,
  now: Date,
): Promise<void> {
  await db
    .update(learningSessions)
    .set({ currentStep, lastActiveAt: now })
    .where(
      and(eq(learningSessions.id, id), isNull(learningSessions.completedAt)),
    );
}

/** Completes the session once. It counts for the day on which it ends. */
export async function completeSession(
  db: Db | Transaction,
  id: string,
  completedAt: Date,
  localDate: string,
): Promise<boolean> {
  const updated = await db
    .update(learningSessions)
    .set({ completedAt, localDate, lastActiveAt: completedAt })
    .where(
      and(eq(learningSessions.id, id), isNull(learningSessions.completedAt)),
    )
    .returning({ id: learningSessions.id });
  return updated.length > 0;
}
