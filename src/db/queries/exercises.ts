import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { ExerciseKind } from "../../domain/constants";
import {
  type AttemptFeedback,
  type AttemptView,
  canOpenSolution,
  type ExerciseProgress,
  isCodeGraded,
  PASS_SCORE,
} from "../../domain/grading";
import { STALL_MS } from "../../domain/lesson";
import {
  type Cause,
  currentTries,
  type HelpView,
  needsDiagnosis,
  type StuckEvent,
} from "../../domain/stuck";
import type { Explanation } from "../../llm/tasks/reteach";
import type { Exercise } from "../../llm/tasks/write-exercises";
import type { Db, Transaction } from "../client";
import {
  attempts,
  concepts,
  detours,
  exercises,
  learningSessions,
  lessons,
} from "../schema";

/** An exercise as the browser may see it before it is graded. */
export type ExerciseView = {
  id: string;
  kind: ExerciseKind;
  afterCard: number | null;
  prompt: string;
  options: string[] | null;
  difficulty: number;
  hintCount: number;
  /** Set when this is a new version of a failed exercise. */
  variantOfId: string | null;
};

// Named one by one, because `answer_key` and `rubric` are private. Development
// builds also send the results of a page's queries to the browser.
const publicColumns = {
  id: exercises.id,
  kind: exercises.kind,
  afterCard: exercises.afterCard,
  prompt: exercises.prompt,
  options: exercises.options,
  difficulty: exercises.difficulty,
  hintCount: sql<number>`cardinality(${exercises.hints})`.mapWith(Number),
  variantOfId: exercises.variantOfId,
};

/**
 * In lesson order. The core exercise is last. Includes its variants, so pass the
 * result to `currentVersions` before it is shown.
 */
export function listLessonExercises(
  db: Db,
  lessonId: string,
): Promise<ExerciseView[]> {
  return db
    .select(publicColumns)
    .from(exercises)
    .where(eq(exercises.lessonId, lessonId))
    .orderBy(sql`${exercises.afterCard} asc nulls last`, asc(exercises.id));
}

/** The exercises from "Add exercises" and their variants, newest first. */
export function listAddedExercises(
  db: Db,
  conceptId: string,
): Promise<ExerciseView[]> {
  return db
    .select(publicColumns)
    .from(exercises)
    .where(
      and(
        eq(exercises.conceptId, conceptId),
        or(
          eq(exercises.source, "added"),
          and(eq(exercises.source, "variant"), isNull(exercises.lessonId)),
        ),
      ),
    )
    .orderBy(desc(exercises.createdAt), asc(exercises.id));
}

/**
 * Short exercises that the learner has passed, oldest first. Their solution may
 * be shown, so a review can ask them again.
 */
export function listReviewExercises(
  db: Db,
  learnerId: string,
  conceptId: string,
): Promise<ExerciseView[]> {
  const passes = db
    .select({ id: attempts.id })
    .from(attempts)
    .where(
      and(
        eq(attempts.exerciseId, exercises.id),
        eq(attempts.learnerId, learnerId),
        gte(attempts.score, PASS_SCORE),
      ),
    );
  return db
    .select(publicColumns)
    .from(exercises)
    .where(
      and(
        eq(exercises.conceptId, conceptId),
        inArray(exercises.kind, ["multiple_choice", "numeric"]),
        exists(passes),
      ),
    )
    .orderBy(asc(exercises.createdAt), asc(exercises.id));
}

export type PrivateExercise = typeof exercises.$inferSelect;

/** With the answer key and the rubric. Never pass the result to the browser. */
export async function getPrivateExercise(
  db: Db,
  id: string,
): Promise<PrivateExercise | null> {
  const [row] = await db.select().from(exercises).where(eq(exercises.id, id));
  return row ?? null;
}

/** Lesson exercises with their keys. The tutor uses this on the server only. */
export function listPrivateLessonExercises(
  db: Db,
  lessonId: string,
): Promise<PrivateExercise[]> {
  return db
    .select()
    .from(exercises)
    .where(eq(exercises.lessonId, lessonId))
    .orderBy(sql`${exercises.afterCard} asc nulls last`, asc(exercises.id));
}

export const toExerciseRow = (exercise: Exercise) => ({
  kind: exercise.kind,
  afterCard: exercise.afterCard,
  prompt: exercise.prompt,
  options: exercise.options,
  difficulty: exercise.difficulty,
  hints: exercise.hints,
  answerKey: exercise.answerKey,
  rubric: exercise.rubric,
});

export async function insertAddedExercises(
  db: Db,
  conceptId: string,
  added: Exercise[],
): Promise<void> {
  await db.insert(exercises).values(
    added.map((exercise) => ({
      ...toExerciseRow(exercise),
      conceptId,
      source: "added" as const,
    })),
  );
}

export async function listPrompts(
  db: Db,
  conceptId: string,
): Promise<string[]> {
  const rows = await db
    .select({ prompt: exercises.prompt })
    .from(exercises)
    .where(eq(exercises.conceptId, conceptId));
  return rows.map(({ prompt }) => prompt);
}

/** The difficulty of the latest full exercise that the learner answered. */
export async function getLatestDifficulty(
  db: Db,
  learnerId: string,
  conceptId: string,
): Promise<number | null> {
  const [row] = await db
    .select({ difficulty: exercises.difficulty })
    .from(attempts)
    .innerJoin(exercises, eq(exercises.id, attempts.exerciseId))
    .where(
      and(
        eq(attempts.learnerId, learnerId),
        eq(exercises.conceptId, conceptId),
        ne(exercises.source, "quick_check"),
      ),
    )
    .orderBy(desc(attempts.createdAt))
    .limit(1);
  return row?.difficulty ?? null;
}

type GradedAttempt = {
  id: string;
  exerciseId: string;
  kind: ExerciseKind;
  answer: string;
  score: number;
  feedback: AttemptFeedback;
};

function toView(attempt: GradedAttempt): AttemptView {
  const { id, answer, score, kind, feedback } = attempt;
  const { dispute, blank, items } = feedback;
  const canDispute = !isCodeGraded(kind) && !blank && score < 1;
  return {
    id,
    answer,
    score,
    passed: score >= PASS_SCORE,
    feedback: feedback.feedback,
    items,
    dispute: dispute
      ? dispute.changed
        ? "changed"
        : "kept"
      : canDispute
        ? "available"
        : null,
  };
}

/** Reads one row of `attempts` for the stuck policy. */
export function toStuckEvent(row: {
  score: number | null;
  blank: boolean;
  cause: Cause | null;
  explained: boolean;
}): StuckEvent {
  const { score, blank, cause, explained } = row;
  const kind =
    score === null
      ? "asked"
      : score >= PASS_SCORE
        ? "pass"
        : blank
          ? "blank"
          : "miss";
  return { kind, cause, explained };
}

type NewestDetour = {
  id: string;
  exerciseId: string;
  active: boolean;
  variantStartedAt: Date | null;
  createdAt: Date;
  concept: string;
  gap: string | null;
  sessionId: string | null;
};

/** The detours that started from these exercises, newest first. */
function listDetoursFrom(
  db: Db,
  learnerId: string,
  exerciseIds: string[],
): Promise<NewestDetour[]> {
  return db
    .select({
      id: detours.id,
      exerciseId: detours.exerciseId,
      active: sql<boolean>`${detours.status} = 'active'`,
      variantStartedAt: detours.variantStartedAt,
      createdAt: detours.createdAt,
      concept: concepts.title,
      gap: lessons.objective,
      sessionId: learningSessions.id,
    })
    .from(detours)
    .innerJoin(concepts, eq(concepts.id, detours.toConceptId))
    .leftJoin(lessons, eq(lessons.id, detours.lessonId))
    .leftJoin(
      learningSessions,
      and(
        eq(learningSessions.lessonId, detours.lessonId),
        eq(learningSessions.learnerId, learnerId),
      ),
    )
    .where(
      and(
        eq(detours.learnerId, learnerId),
        inArray(detours.exerciseId, exerciseIds),
      ),
    )
    .orderBy(desc(detours.createdAt), desc(learningSessions.startedAt));
}

type HistoryEntry = {
  id: string;
  exerciseId: string;
  kind: ExerciseKind;
  afterCard: number | null;
  answer: string;
  score: number | null;
  feedback: AttemptFeedback | null;
  createdAt: Date;
  cause: Cause | null;
  gap: string | null;
  explanation: Explanation | null;
};

function toHelp(
  rows: HistoryEntry[],
  detour: NewestDetour | undefined,
  hasVariant: boolean,
  now: Date,
): HelpView | null {
  const events = rows.map(({ score, feedback, cause, explanation }) =>
    toStuckEvent({
      score,
      blank: feedback?.blank ?? false,
      cause,
      explained: explanation !== null,
    }),
  );
  // A quick check has its hints and its solution instead.
  if (rows[0].afterCard !== null || events.some((e) => e.kind === "pass")) {
    return null;
  }
  if (detour?.active) {
    const { id, concept, gap, sessionId } = detour;
    return { kind: "detour", detourId: id, concept, gap: gap ?? "", sessionId };
  }
  if (
    detour &&
    !hasVariant &&
    rows[rows.length - 1].createdAt <= detour.createdAt
  ) {
    const { variantStartedAt } = detour;
    const writing =
      variantStartedAt !== null &&
      now.getTime() - variantStartedAt.getTime() <= STALL_MS;
    return { kind: "variant", detourId: detour.id, writing };
  }
  if (needsDiagnosis(events)) {
    return { kind: "needed" };
  }
  const latest = rows.findLast(({ feedback }) => !feedback?.blank);
  if (latest?.explanation) {
    return { kind: "explained", explanation: latest.explanation };
  }
  return latest?.cause === "slip" && latest.gap
    ? { kind: "slip", gap: latest.gap }
    : null;
}

/** What the learner has done on each exercise. Exercises without a history are left out. */
export async function getProgress(
  db: Db,
  learnerId: string,
  exerciseIds: string[],
  now = new Date(),
): Promise<Record<string, ExerciseProgress>> {
  if (exerciseIds.length === 0) {
    return {};
  }
  const [rows, started, variants] = await Promise.all([
    db
      .select({
        id: attempts.id,
        exerciseId: attempts.exerciseId,
        kind: exercises.kind,
        afterCard: exercises.afterCard,
        answer: attempts.answerSource,
        score: attempts.score,
        feedback: attempts.feedback,
        createdAt: attempts.createdAt,
        // Without the evidence, because it can quote the answer key.
        cause: sql<Cause | null>`${attempts.diagnosis} ->> 'cause'`,
        gap: sql<string | null>`${attempts.diagnosis} ->> 'gap'`,
        explanation: sql<Explanation | null>`nullif(${attempts.diagnosis} -> 'explanation', 'null'::jsonb)`,
      })
      .from(attempts)
      .innerJoin(exercises, eq(exercises.id, attempts.exerciseId))
      .where(
        and(
          eq(attempts.learnerId, learnerId),
          inArray(attempts.exerciseId, exerciseIds),
        ),
      )
      .orderBy(asc(attempts.createdAt)),
    listDetoursFrom(db, learnerId, exerciseIds),
    db
      .select({ variantOfId: exercises.variantOfId })
      .from(exercises)
      .where(inArray(exercises.variantOfId, exerciseIds)),
  ]);

  const byExercise = new Map<string, HistoryEntry[]>();
  for (const row of rows) {
    byExercise.set(row.exerciseId, [
      ...(byExercise.get(row.exerciseId) ?? []),
      row,
    ]);
  }
  return Object.fromEntries(
    [...byExercise].map(([id, history]) => {
      const graded = history.flatMap(({ score, feedback, ...row }) =>
        score !== null && feedback !== null ? [{ ...row, score, feedback }] : [],
      );
      const own = started.filter(({ exerciseId }) => exerciseId === id);
      const ended = new Set(
        own.filter(({ active }) => !active).map((detour) => detour.id),
      );
      const progress: ExerciseProgress = {
        attempts: graded.length,
        passed: graded.some(({ score }) => score >= PASS_SCORE),
        canOpenSolution: canOpenSolution(
          graded.map(({ score, feedback }) => ({
            score,
            blank: feedback.blank,
          })),
        ),
        latest:
          graded.length > 0 ? toView(graded[graded.length - 1]) : null,
        help: toHelp(
          currentTries(history),
          own[0],
          variants.some(({ variantOfId }) => variantOfId === id),
          now,
        ),
        seen: history[history.length - 1].id,
        revision:
          history.length +
          history.filter(({ cause }) => cause !== null).length +
          graded.filter(({ feedback }) => feedback.dispute !== null).length +
          ended.size,
      };
      return [id, progress];
    }),
  );
}

export async function insertAttempt(
  db: Db | Transaction,
  attempt: {
    learnerId: string;
    exerciseId: string;
    answerSource: string;
    score: number;
    feedback: AttemptFeedback;
    hintsUsed: number;
  },
): Promise<string> {
  // Not `now()`, which is when the transaction started to wait for its lock.
  const [{ id }] = await db
    .insert(attempts)
    .values({ ...attempt, createdAt: sql`clock_timestamp()` })
    .returning({ id: attempts.id });
  return id;
}

export async function getAttempt(
  db: Db,
  learnerId: string,
  id: string,
): Promise<typeof attempts.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(attempts)
    .where(and(eq(attempts.id, id), eq(attempts.learnerId, learnerId)));
  return row ?? null;
}

/** Saves the result of a dispute. False when the attempt already has one. */
export async function updateDisputedAttempt(
  db: Db | Transaction,
  id: string,
  score: number,
  feedback: AttemptFeedback,
): Promise<boolean> {
  const updated = await db
    .update(attempts)
    .set({ score, feedback })
    .where(
      and(
        eq(attempts.id, id),
        sql`${attempts.feedback} -> 'dispute' = 'null'::jsonb`,
      ),
    )
    .returning({ id: attempts.id });
  return updated.length > 0;
}
