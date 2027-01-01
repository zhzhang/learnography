import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { AttemptFeedback } from "../../domain/grading";
import { coreStep, STALL_MS } from "../../domain/lesson";
import {
  nestedDetours,
  type StoredDiagnosis,
  type StuckEvent,
} from "../../domain/stuck";
import type { Exercise } from "../../llm/tasks/write-exercises";
import type { Db, Transaction } from "../client";
import {
  attempts,
  concepts,
  detours,
  exercises,
  learnerConcepts,
  learners,
  learningSessions,
  lessons,
} from "../schema";
import { toExerciseRow, toStuckEvent } from "./exercises";
import type { Concept } from "./graph";
import { type LessonJob, openSession } from "./lessons";
import { awardXp, recordActiveDay } from "./motivation";

/**
 * Runs a change to the attempts and detours of a learner alone. What a change may
 * do depends on all of them, so two tabs could otherwise open or end a detour
 * twice. Take this lock before the graph lock, never after it.
 */
export function withLearnerLock<T>(
  db: Db,
  learnerId: string,
  change: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: learners.id })
      .from(learners)
      .where(eq(learners.id, learnerId))
      .for("no key update");
    return change(tx);
  });
}

export type HistoryRow = {
  id: string;
  answer: string;
  score: number | null;
  feedback: AttemptFeedback | null;
  diagnosis: StoredDiagnosis | null;
};

/** Oldest first. It has the diagnoses, so it must not reach the browser. */
export function getHistory(
  db: Db | Transaction,
  learnerId: string,
  exerciseId: string,
): Promise<HistoryRow[]> {
  return db
    .select({
      id: attempts.id,
      answer: attempts.answerSource,
      score: attempts.score,
      feedback: attempts.feedback,
      diagnosis: attempts.diagnosis,
    })
    .from(attempts)
    .where(
      and(
        eq(attempts.learnerId, learnerId),
        eq(attempts.exerciseId, exerciseId),
      ),
    )
    .orderBy(asc(attempts.createdAt));
}

export const toEvents = (history: HistoryRow[]): StuckEvent[] =>
  history.map(({ score, feedback, diagnosis }) =>
    toStuckEvent({
      score,
      blank: feedback?.blank ?? false,
      cause: diagnosis?.cause ?? null,
      explained: (diagnosis?.explanation ?? null) !== null,
    }),
  );

/** Saves a diagnosis on an attempt, or on a new "I am stuck" row. */
export async function saveDiagnosis(
  tx: Transaction,
  input: {
    learnerId: string;
    exerciseId: string;
    target: { attemptId: string } | { draft: string; hintsUsed: number };
    diagnosis: StoredDiagnosis;
  },
): Promise<void> {
  const { learnerId, exerciseId, target, diagnosis } = input;
  if ("attemptId" in target) {
    await tx
      .update(attempts)
      .set({ diagnosis })
      .where(eq(attempts.id, target.attemptId));
    return;
  }
  await tx.insert(attempts).values({
    learnerId,
    exerciseId,
    answerSource: target.draft,
    hintsUsed: target.hintsUsed,
    diagnosis,
    createdAt: sql`clock_timestamp()`,
  });
}

type ActiveDetour = Pick<
  typeof detours.$inferSelect,
  "id" | "exerciseId" | "lessonId" | "toConceptId" | "parentDetourId"
>;

export function listActiveDetours(
  db: Db | Transaction,
  learnerId: string,
): Promise<ActiveDetour[]> {
  return db
    .select({
      id: detours.id,
      exerciseId: detours.exerciseId,
      lessonId: detours.lessonId,
      toConceptId: detours.toConceptId,
      parentDetourId: detours.parentDetourId,
    })
    .from(detours)
    .where(and(eq(detours.learnerId, learnerId), eq(detours.status, "active")));
}

/** One run of the job that writes a variant, like `LessonJob`. */
export type VariantJob = { detourId: string; startedAt: Date };

export type OpenedDetour = {
  target: Concept;
  lesson: LessonJob;
  variant: VariantJob;
};

/** Creates the detour with its lesson, already claimed, and an open session. */
export async function insertDetour(
  tx: Transaction,
  input: {
    learnerId: string;
    exercise: { id: string; conceptId: string };
    parentDetourId: string | null;
    target: Concept;
    objective: string;
    now: Date;
    localDate: string;
  },
): Promise<OpenedDetour> {
  const { learnerId, exercise, target, now } = input;
  const [lesson] = await tx
    .insert(lessons)
    .values({
      conceptId: target.id,
      kind: "detour",
      objective: input.objective,
      status: "generating",
      generationStartedAt: now,
    })
    .returning();
  await openSession(tx, { learnerId, lesson, now, localDate: input.localDate });
  const [{ id }] = await tx
    .insert(detours)
    .values({
      learnerId,
      exerciseId: exercise.id,
      fromConceptId: exercise.conceptId,
      toConceptId: target.id,
      lessonId: lesson.id,
      parentDetourId: input.parentDetourId,
      variantStartedAt: now,
      createdAt: sql`clock_timestamp()`,
    })
    .returning({ id: detours.id });
  return {
    target,
    lesson: { lesson, startedAt: now },
    variant: { detourId: id, startedAt: now },
  };
}

type Ending = { learnerId: string; now: Date; localDate: string };

/**
 * Ends a detour. Detours inside it have lost their purpose, so they end as well,
 * without credit. Only a passed detour earns XP and a streak day. The lesson that waited opens at its exercise again.
 */
async function endDetour(
  tx: Transaction,
  active: ActiveDetour[],
  detour: ActiveDetour,
  status: "passed" | "already_known",
  { learnerId, now, localDate }: Ending,
): Promise<void> {
  const nested = nestedDetours(detour.id, active);
  if (nested.length > 0) {
    await tx
      .update(detours)
      .set({ status: "already_known", completedAt: now })
      .where(inArray(detours.id, nested));
  }
  await tx
    .update(detours)
    .set({ status, completedAt: now })
    .where(eq(detours.id, detour.id));
  if (status === "passed" && detour.lessonId) {
    await tx
      .update(learningSessions)
      .set({ completedAt: now, lastActiveAt: now, localDate })
      .where(
        and(
          eq(learningSessions.learnerId, learnerId),
          eq(learningSessions.lessonId, detour.lessonId),
          isNull(learningSessions.completedAt),
        ),
      );
  }
  if (status === "passed") {
    await awardXp(tx, learnerId, "detour_completed", detour.id);
    await recordActiveDay(tx, learnerId, localDate);
  }

  const [waiting] = await tx
    .select({ sessionId: learningSessions.id, cards: lessons.cards })
    .from(exercises)
    .innerJoin(lessons, eq(lessons.id, exercises.lessonId))
    .innerJoin(
      learningSessions,
      and(
        eq(learningSessions.lessonId, lessons.id),
        eq(learningSessions.learnerId, learnerId),
      ),
    )
    .where(eq(exercises.id, detour.exerciseId))
    .orderBy(desc(learningSessions.startedAt))
    .limit(1);
  if (waiting?.cards) {
    await tx
      .update(learningSessions)
      .set({
        currentStep: coreStep(waiting.cards.cards.length),
        lastActiveAt: now,
      })
      .where(eq(learningSessions.id, waiting.sessionId));
  }
}

/** Ends the detours that a passed exercise ends. Does nothing the second time. */
export async function endDetoursOfPass(
  tx: Transaction,
  exercise: { id: string; lessonId: string | null; afterCard: number | null },
  ending: Ending,
): Promise<void> {
  let active = await listActiveDetours(tx, ending.learnerId);
  const waiting = active.find(({ exerciseId }) => exerciseId === exercise.id);
  if (waiting) {
    // A dispute or another tab settled the exercise without the detour.
    await endDetour(tx, active, waiting, "already_known", ending);
    active = await listActiveDetours(tx, ending.learnerId);
  }
  const own = active.find(
    ({ lessonId }) => lessonId !== null && lessonId === exercise.lessonId,
  );
  if (own && exercise.afterCard === null) {
    await endDetour(tx, active, own, "passed", ending);
  }
}

/** "I already know this". Does nothing when the detour is over. */
export async function skipDetour(
  tx: Transaction,
  detourId: string,
  ending: Ending,
): Promise<void> {
  const { learnerId } = ending;
  const active = await listActiveDetours(tx, learnerId);
  const detour = active.find(({ id }) => id === detourId);
  if (!detour) {
    return;
  }
  await tx
    .insert(learnerConcepts)
    .values({ learnerId, conceptId: detour.toConceptId, state: "known" })
    .onConflictDoUpdate({
      target: [learnerConcepts.learnerId, learnerConcepts.conceptId],
      set: { state: "known" },
      setWhere: sql`${learnerConcepts.state} <> 'mastered'`,
    });
  await endDetour(tx, active, detour, "already_known", ending);
}

export type Detour = typeof detours.$inferSelect;

export async function getDetour(
  db: Db,
  learnerId: string,
  where: { id: string } | { lessonId: string },
): Promise<Detour | null> {
  const [detour] = await db
    .select()
    .from(detours)
    .where(
      and(
        eq(detours.learnerId, learnerId),
        "id" in where
          ? eq(detours.id, where.id)
          : eq(detours.lessonId, where.lessonId),
      ),
    );
  return detour ?? null;
}

/** What the learner has covered or skipped on the way to a concept. */
export function listEndedDetours(
  db: Db,
  learnerId: string,
  fromConceptId: string,
): Promise<{ concept: string; status: Detour["status"] }[]> {
  return db
    .select({ concept: concepts.title, status: detours.status })
    .from(detours)
    .innerJoin(concepts, eq(concepts.id, detours.toConceptId))
    .where(
      and(
        eq(detours.learnerId, learnerId),
        eq(detours.fromConceptId, fromConceptId),
        isNotNull(detours.completedAt),
      ),
    )
    .orderBy(asc(detours.createdAt));
}

/** Where a detour started: a lesson session, or the concept page for practice. */
export type DetourOrigin = {
  conceptId: string;
  title: string;
  sessionId: string | null;
};

/** The places that wait for a detour, outermost first. */
export async function listOrigins(
  db: Db,
  learnerId: string,
  detour: Detour,
): Promise<DetourOrigin[]> {
  const [origin] = await db
    .select({
      conceptId: concepts.id,
      title: concepts.title,
      sessionId: learningSessions.id,
    })
    .from(exercises)
    .innerJoin(concepts, eq(concepts.id, exercises.conceptId))
    .leftJoin(
      learningSessions,
      and(
        eq(learningSessions.lessonId, exercises.lessonId),
        eq(learningSessions.learnerId, learnerId),
      ),
    )
    .where(eq(exercises.id, detour.exerciseId))
    .orderBy(desc(learningSessions.startedAt))
    .limit(1);
  const parent =
    detour.parentDetourId &&
    (await getDetour(db, learnerId, { id: detour.parentDetourId }));
  return [
    ...(parent ? await listOrigins(db, learnerId, parent) : []),
    origin,
  ];
}

/** Takes a variant that no job is writing. Returns null when one is. */
export async function claimVariant(
  db: Db,
  learnerId: string,
  detourId: string,
  now: Date,
): Promise<VariantJob | null> {
  const claimed = await db
    .update(detours)
    .set({ variantStartedAt: now })
    .where(
      and(
        eq(detours.id, detourId),
        eq(detours.learnerId, learnerId),
        or(
          isNull(detours.variantStartedAt),
          lt(detours.variantStartedAt, new Date(now.getTime() - STALL_MS)),
        ),
        sql`not exists (select 1 from ${exercises} where ${exercises.variantOfId} = ${detours.exerciseId})`,
      ),
    )
    .returning({ id: detours.id });
  return claimed.length > 0 ? { detourId, startedAt: now } : null;
}

const isCurrent = ({ detourId, startedAt }: VariantJob) =>
  and(eq(detours.id, detourId), eq(detours.variantStartedAt, startedAt));

/** Restarts the 3 minutes, or null when a retry has replaced the job. */
export async function touchVariant(
  db: Db,
  job: VariantJob,
  now: Date,
): Promise<VariantJob | null> {
  const touched = await db
    .update(detours)
    .set({ variantStartedAt: now })
    .where(isCurrent(job))
    .returning({ id: detours.id });
  return touched.length > 0 ? { ...job, startedAt: now } : null;
}

/** Ends the job, with the variant or without one. */
export function finishVariant(
  db: Db,
  job: VariantJob,
  result: {
    original: Pick<
      typeof exercises.$inferSelect,
      "id" | "conceptId" | "lessonId"
    >;
    variant: Exercise;
  } | null,
): Promise<void> {
  return db.transaction(async (tx) => {
    const ended = await tx
      .update(detours)
      .set({ variantStartedAt: null })
      .where(isCurrent(job))
      .returning({ id: detours.id });
    if (ended.length === 0 || !result) {
      return;
    }
    const { original, variant } = result;
    await tx
      .insert(exercises)
      .values({
        ...toExerciseRow(variant),
        conceptId: original.conceptId,
        lessonId: original.lessonId,
        source: "variant",
        variantOfId: original.id,
      })
      .onConflictDoNothing();
  });
}
