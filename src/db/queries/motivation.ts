import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  or,
  sql,
  sum,
} from "drizzle-orm";
import type { LearnerConceptState } from "../../domain/constants";
import type {
  ConceptCandidate,
  OpenSession,
  PracticeReturn,
} from "../../domain/continue";
import { PASS_SCORE } from "../../domain/grading";
import { type Mastery, readMastery } from "../../domain/mastery";
import {
  firstCard,
  type FsrsCard,
  fromStoredCard,
  toStoredCard,
} from "../../domain/review";
import { daysToSave, type StreakDay } from "../../domain/streak";
import { XP, type XpReason } from "../../domain/xp";
import type { Db, Transaction } from "../client";
import {
  attempts,
  concepts,
  detours,
  exercises,
  goals,
  learnerConcepts,
  learningSessions,
  lessons,
  streakDays,
  xpEvents,
} from "../schema";
import { listLessonSummaries } from "./lessons";

// The functions that take a Transaction give credit. Call them inside
// `withLearnerLock`, next to the change that earns it, so that both are saved or
// neither is.

/** Awards XP once per reason and source. */
export async function awardXp(
  tx: Transaction,
  learnerId: string,
  reason: XpReason,
  sourceId: string,
): Promise<void> {
  await tx
    .insert(xpEvents)
    .values({ learnerId, reason, amount: XP[reason], sourceId })
    .onConflictDoNothing();
}

export function listStreakDays(
  db: Db | Transaction,
  learnerId: string,
): Promise<StreakDay[]> {
  return db
    .select({ localDate: streakDays.localDate, kind: streakDays.kind })
    .from(streakDays)
    .where(eq(streakDays.learnerId, learnerId))
    .orderBy(asc(streakDays.localDate));
}

/** Counts today for the streak, and saves the freezes that were used before. */
export async function recordActiveDay(
  tx: Transaction,
  learnerId: string,
  today: string,
): Promise<void> {
  const days = daysToSave(await listStreakDays(tx, learnerId), today);
  if (days.length > 0) {
    await tx
      .insert(streakDays)
      .values(days.map((day) => ({ learnerId, ...day })))
      .onConflictDoNothing();
  }
}

export async function getMastery(
  db: Db | Transaction,
  learnerId: string,
  conceptId: string,
): Promise<Mastery> {
  const [plan, rows] = await Promise.all([
    listLessonSummaries(db, learnerId, conceptId),
    db
      .select({
        id: exercises.id,
        variantOfId: exercises.variantOfId,
        score: max(attempts.score),
        lastAttemptAt: max(attempts.createdAt),
      })
      .from(exercises)
      .leftJoin(
        attempts,
        and(
          eq(attempts.exerciseId, exercises.id),
          eq(attempts.learnerId, learnerId),
          isNotNull(attempts.score),
        ),
      )
      .where(
        and(
          eq(exercises.conceptId, conceptId),
          ne(exercises.source, "quick_check"),
        ),
      )
      .groupBy(exercises.id),
  ]);
  return readMastery(plan, rows);
}

/** Marks the concept mastered when it is, and creates its first review card. */
export async function updateMastery(
  tx: Transaction,
  learnerId: string,
  conceptId: string,
  now: Date,
): Promise<void> {
  const where = and(
    eq(learnerConcepts.learnerId, learnerId),
    eq(learnerConcepts.conceptId, conceptId),
  );
  const [row] = await tx.select().from(learnerConcepts).where(where);
  if (
    row?.state === "mastered" ||
    !(await getMastery(tx, learnerId, conceptId)).mastered
  ) {
    return;
  }
  const card = await firstCard(conceptId, now);
  const mastered = {
    state: "mastered" as const,
    fsrsCard: toStoredCard(card),
    dueAt: card.dueAt,
  };
  await tx
    .insert(learnerConcepts)
    .values({ learnerId, conceptId, ...mastered })
    .onConflictDoUpdate({
      target: [learnerConcepts.learnerId, learnerConcepts.conceptId],
      set: mastered,
    });
}

export type ReviewCard = { conceptId: string; title: string; card: FsrsCard };

export async function listReviewCards(
  db: Db | Transaction,
  learnerId: string,
): Promise<ReviewCard[]> {
  const rows = await db
    .select({
      conceptId: concepts.id,
      title: concepts.title,
      card: learnerConcepts.fsrsCard,
    })
    .from(learnerConcepts)
    .innerJoin(concepts, eq(concepts.id, learnerConcepts.conceptId))
    .where(
      and(
        eq(learnerConcepts.learnerId, learnerId),
        isNotNull(learnerConcepts.fsrsCard),
      ),
    )
    .orderBy(asc(learnerConcepts.dueAt), asc(concepts.id));
  return rows.flatMap(({ card, ...row }) =>
    card ? [{ ...row, card: fromStoredCard(card) }] : [],
  );
}

export async function saveReviewCard(
  tx: Transaction,
  learnerId: string,
  conceptId: string,
  card: FsrsCard,
): Promise<void> {
  await tx
    .update(learnerConcepts)
    .set({ fsrsCard: toStoredCard(card), dueAt: card.dueAt })
    .where(
      and(
        eq(learnerConcepts.learnerId, learnerId),
        eq(learnerConcepts.conceptId, conceptId),
      ),
    );
}

export type ReviewSession = {
  id: string;
  currentStep: number;
  completedAt: Date | null;
};

const reviewColumns = {
  id: learningSessions.id,
  currentStep: learningSessions.currentStep,
  completedAt: learningSessions.completedAt,
};

export async function getReviewSession(
  db: Db | Transaction,
  learnerId: string,
  id: string,
): Promise<ReviewSession | null> {
  const [session] = await db
    .select(reviewColumns)
    .from(learningSessions)
    .where(
      and(
        eq(learningSessions.id, id),
        eq(learningSessions.learnerId, learnerId),
        eq(learningSessions.kind, "review"),
      ),
    );
  return session ?? null;
}

/** Opens the unfinished review session, or starts one. */
export async function openReviewSession(
  tx: Transaction,
  input: { learnerId: string; now: Date; localDate: string },
): Promise<string> {
  const { learnerId, now, localDate } = input;
  const [open] = await tx
    .update(learningSessions)
    .set({ lastActiveAt: now })
    .where(
      and(
        eq(learningSessions.learnerId, learnerId),
        eq(learningSessions.kind, "review"),
        isNull(learningSessions.completedAt),
      ),
    )
    .returning({ id: learningSessions.id });
  if (open) {
    return open.id;
  }
  const [session] = await tx
    .insert(learningSessions)
    .values({ learnerId, kind: "review", lastActiveAt: now, localDate })
    .returning({ id: learningSessions.id });
  return session.id;
}

export type FinishedSession = {
  id: string;
  localDate: string;
  lesson: {
    id: string;
    kind: "core" | "detour";
    conceptId: string;
    title: string;
    /** The state of its concept. */
    state: LearnerConceptState | null;
    objective: string;
  } | null;
};

export async function getFinishedSession(
  db: Db,
  learnerId: string,
  id: string,
): Promise<FinishedSession | null> {
  const [session] = await db
    .select({
      id: learningSessions.id,
      localDate: learningSessions.localDate,
      lesson: {
        id: lessons.id,
        kind: lessons.kind,
        conceptId: lessons.conceptId,
        title: sql<string>`${concepts.title}`,
        state: sql<LearnerConceptState | null>`${learnerConcepts.state}`,
        objective: lessons.objective,
      },
    })
    .from(learningSessions)
    .leftJoin(lessons, eq(lessons.id, learningSessions.lessonId))
    .leftJoin(concepts, eq(concepts.id, lessons.conceptId))
    .leftJoin(
      learnerConcepts,
      and(
        eq(learnerConcepts.conceptId, lessons.conceptId),
        eq(learnerConcepts.learnerId, learnerId),
      ),
    )
    .where(
      and(
        eq(learningSessions.id, id),
        eq(learningSessions.learnerId, learnerId),
        isNotNull(learningSessions.completedAt),
      ),
    );
  return session ?? null;
}

export async function getXpTotal(db: Db, learnerId: string): Promise<number> {
  const [{ total }] = await db
    .select({ total: sum(xpEvents.amount).mapWith(Number) })
    .from(xpEvents)
    .where(eq(xpEvents.learnerId, learnerId));
  return total ?? 0;
}

export type XpLine = { reason: XpReason; count: number; amount: number };

/** What a lesson earned: itself, its detour, and the answers to its exercises. */
export function listLessonXp(
  db: Db,
  learnerId: string,
  lessonId: string,
): Promise<XpLine[]> {
  const ofLesson = db
    .select({ id: exercises.id })
    .from(exercises)
    .where(eq(exercises.lessonId, lessonId));
  const ofAttempts = db
    .select({ id: attempts.id })
    .from(attempts)
    .where(inArray(attempts.exerciseId, ofLesson));
  const ofDetour = db
    .select({ id: detours.id })
    .from(detours)
    .where(eq(detours.lessonId, lessonId));
  return db
    .select({
      reason: xpEvents.reason,
      count: sql<number>`count(*)`.mapWith(Number),
      amount: sum(xpEvents.amount).mapWith(Number),
    })
    .from(xpEvents)
    .where(
      and(
        eq(xpEvents.learnerId, learnerId),
        or(
          eq(xpEvents.sourceId, lessonId),
          inArray(xpEvents.sourceId, ofLesson),
          inArray(xpEvents.sourceId, ofAttempts),
          inArray(xpEvents.sourceId, ofDetour),
        ),
      ),
    )
    .groupBy(xpEvents.reason)
    .orderBy(asc(xpEvents.reason));
}

export type OpenSessionRow = OpenSession & {
  id: string;
  currentStep: number;
  concept: { title: string } | null;
  lesson: Pick<
    typeof lessons.$inferSelect,
    "objective" | "cards" | "status"
  > | null;
};

export function listOpenSessions(
  db: Db,
  learnerId: string,
): Promise<OpenSessionRow[]> {
  return db
    .select({
      id: learningSessions.id,
      kind: learningSessions.kind,
      currentStep: learningSessions.currentStep,
      lastActiveAt: learningSessions.lastActiveAt,
      concept: { title: concepts.title },
      lesson: {
        objective: lessons.objective,
        cards: lessons.cards,
        status: lessons.status,
      },
      detour: detours.status,
      waits: sql<boolean>`exists (
        select 1 from ${detours} as waiting
        join ${exercises} as failed on failed.id = waiting.exercise_id
        where waiting.learner_id = ${learnerId}
          and waiting.status = 'active'
          and failed.lesson_id = ${learningSessions.lessonId}
      )`,
    })
    .from(learningSessions)
    .leftJoin(lessons, eq(lessons.id, learningSessions.lessonId))
    .leftJoin(concepts, eq(concepts.id, lessons.conceptId))
    .leftJoin(
      detours,
      and(eq(detours.lessonId, lessons.id), eq(detours.learnerId, learnerId)),
    )
    .where(
      and(
        eq(learningSessions.learnerId, learnerId),
        isNull(learningSessions.completedAt),
      ),
    )
    .orderBy(desc(learningSessions.lastActiveAt));
}

/**
 * Practice exercises whose side quest is over and whose current version is not
 * passed. They have no lesson session, so Continue finds them here.
 */
export async function listPracticeReturns(
  db: Db,
  learnerId: string,
): Promise<PracticeReturn[]> {
  const ended = await db
    .select({
      exerciseId: detours.exerciseId,
      conceptId: exercises.conceptId,
      title: concepts.title,
      completedAt: detours.completedAt,
    })
    .from(detours)
    .innerJoin(exercises, eq(exercises.id, detours.exerciseId))
    .innerJoin(concepts, eq(concepts.id, exercises.conceptId))
    .where(
      and(
        eq(detours.learnerId, learnerId),
        isNull(exercises.lessonId),
        isNotNull(detours.completedAt),
        ne(detours.status, "active"),
      ),
    );
  if (ended.length === 0) {
    return [];
  }
  const conceptIds = [...new Set(ended.map(({ conceptId }) => conceptId))];
  const rows = await db
    .select({
      id: exercises.id,
      variantOfId: exercises.variantOfId,
      conceptId: exercises.conceptId,
    })
    .from(exercises)
    .where(inArray(exercises.conceptId, conceptIds));
  const childOf = new Map(
    rows.flatMap(({ id, variantOfId }) =>
      variantOfId ? [[variantOfId, id] as const] : [],
    ),
  );
  const currentOf = (id: string): string => {
    const child = childOf.get(id);
    return child ? currentOf(child) : id;
  };
  const currentIds = [...new Set(ended.map(({ exerciseId }) => currentOf(exerciseId)))];
  const scored = await db
    .select({
      exerciseId: attempts.exerciseId,
      score: max(attempts.score),
      at: max(attempts.createdAt),
    })
    .from(attempts)
    .where(
      and(
        eq(attempts.learnerId, learnerId),
        inArray(attempts.exerciseId, currentIds),
        isNotNull(attempts.score),
      ),
    )
    .groupBy(attempts.exerciseId);
  const byExercise = new Map(scored.map((row) => [row.exerciseId, row]));
  const latest = new Map<string, PracticeReturn>();
  for (const row of ended) {
    const exerciseId = currentOf(row.exerciseId);
    const progress = byExercise.get(exerciseId);
    if ((progress?.score ?? 0) >= PASS_SCORE) {
      continue;
    }
    const endedAt = row.completedAt!;
    const lastActiveAt =
      progress?.at && progress.at > endedAt ? progress.at : endedAt;
    const previous = latest.get(exerciseId);
    if (!previous || previous.lastActiveAt < lastActiveAt) {
      latest.set(exerciseId, {
        conceptId: row.conceptId,
        title: row.title,
        exerciseId,
        lastActiveAt,
      });
    }
  }
  return [...latest.values()];
}

/** The goals, and the concepts whose own lessons the learner has opened. */
export async function listCandidates(
  db: Db,
  learnerId: string,
): Promise<(ConceptCandidate & { conceptId: string; title: string })[]> {
  const isCore = and(
    eq(lessons.conceptId, concepts.id),
    eq(lessons.kind, "core"),
  );
  const done = db
    .select({ id: learningSessions.id })
    .from(learningSessions)
    .where(
      and(
        eq(learningSessions.learnerId, learnerId),
        eq(learningSessions.lessonId, lessons.id),
        isNotNull(learningSessions.completedAt),
      ),
    );
  const [plans, activity, wanted] = await Promise.all([
    db
      .select({
        conceptId: concepts.id,
        title: concepts.title,
        state: learnerConcepts.state,
        lessonsPlanned: sql<number>`count(${lessons.id})`.mapWith(Number),
        lessonsDone:
          sql<number>`count(${lessons.id}) filter (where exists (${done}))`.mapWith(
            Number,
          ),
      })
      .from(concepts)
      .leftJoin(lessons, isCore)
      .leftJoin(
        learnerConcepts,
        and(
          eq(learnerConcepts.conceptId, concepts.id),
          eq(learnerConcepts.learnerId, learnerId),
        ),
      )
      .groupBy(concepts.id, learnerConcepts.state),
    db
      .select({
        conceptId: lessons.conceptId,
        at: max(learningSessions.lastActiveAt),
      })
      .from(learningSessions)
      .innerJoin(lessons, eq(lessons.id, learningSessions.lessonId))
      .where(
        and(eq(learningSessions.learnerId, learnerId), eq(lessons.kind, "core")),
      )
      .groupBy(lessons.conceptId),
    db
      .select({ conceptId: goals.conceptId, at: max(goals.createdAt) })
      .from(goals)
      .where(and(eq(goals.learnerId, learnerId), eq(goals.status, "active")))
      .groupBy(goals.conceptId),
  ]);
  const lastActive = new Map<string, Date>();
  for (const { conceptId, at } of [...activity, ...wanted]) {
    const other = lastActive.get(conceptId);
    if (at && (!other || other < at)) {
      lastActive.set(conceptId, at);
    }
  }
  return plans.flatMap((plan) => {
    const lastActiveAt = lastActive.get(plan.conceptId);
    return lastActiveAt
      ? [{ ...plan, state: plan.state ?? "unknown", lastActiveAt }]
      : [];
  });
}
