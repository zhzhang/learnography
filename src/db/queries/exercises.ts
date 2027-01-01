import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { ExerciseKind } from "../../domain/constants";
import {
  type AttemptFeedback,
  type AttemptView,
  canOpenSolution,
  type ExerciseProgress,
  isCodeGraded,
  PASS_SCORE,
} from "../../domain/grading";
import type { Exercise } from "../../llm/tasks/write-exercises";
import type { Db } from "../client";
import { attempts, exercises } from "../schema";

/** An exercise as the browser may see it before it is graded. */
export type ExerciseView = {
  id: string;
  kind: ExerciseKind;
  afterCard: number | null;
  prompt: string;
  options: string[] | null;
  difficulty: number;
  hintCount: number;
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
};

/** In lesson order. The core exercise is last. */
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

/** The exercises from "Add exercises", newest first. */
export function listAddedExercises(
  db: Db,
  conceptId: string,
): Promise<ExerciseView[]> {
  return db
    .select(publicColumns)
    .from(exercises)
    .where(
      and(eq(exercises.conceptId, conceptId), eq(exercises.source, "added")),
    )
    .orderBy(desc(exercises.createdAt), asc(exercises.id));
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

/** What the learner has done on each exercise. Exercises without attempts are left out. */
export async function getProgress(
  db: Db,
  learnerId: string,
  exerciseIds: string[],
): Promise<Record<string, ExerciseProgress>> {
  if (exerciseIds.length === 0) {
    return {};
  }
  const rows = await db
    .select({
      id: attempts.id,
      exerciseId: attempts.exerciseId,
      kind: exercises.kind,
      answer: attempts.answerSource,
      score: attempts.score,
      feedback: attempts.feedback,
    })
    .from(attempts)
    .innerJoin(exercises, eq(exercises.id, attempts.exerciseId))
    .where(
      and(
        eq(attempts.learnerId, learnerId),
        inArray(attempts.exerciseId, exerciseIds),
      ),
    )
    .orderBy(asc(attempts.createdAt));

  const byExercise = new Map<string, GradedAttempt[]>();
  for (const { score, feedback, ...row } of rows) {
    if (score !== null && feedback !== null) {
      const list = byExercise.get(row.exerciseId) ?? [];
      list.push({ ...row, score, feedback });
      byExercise.set(row.exerciseId, list);
    }
  }
  return Object.fromEntries(
    [...byExercise].map(([id, list]) => [
      id,
      {
        attempts: list.length,
        passed: list.some(({ score }) => score >= PASS_SCORE),
        canOpenSolution: canOpenSolution(
          list.map(({ score, feedback }) => ({ score, blank: feedback.blank })),
        ),
        latest: toView(list[list.length - 1]),
      },
    ]),
  );
}

export async function insertAttempt(
  db: Db,
  attempt: {
    learnerId: string;
    exerciseId: string;
    answerSource: string;
    score: number;
    feedback: AttemptFeedback;
    hintsUsed: number;
  },
): Promise<void> {
  await db.insert(attempts).values(attempt);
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

/** Saves the result of a dispute, unless the attempt already has one. */
export async function updateDisputedAttempt(
  db: Db,
  id: string,
  score: number,
  feedback: AttemptFeedback,
): Promise<void> {
  await db
    .update(attempts)
    .set({ score, feedback })
    .where(
      and(
        eq(attempts.id, id),
        sql`${attempts.feedback} -> 'dispute' = 'null'::jsonb`,
      ),
    );
}
