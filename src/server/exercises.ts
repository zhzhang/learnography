import { type Db, getDb, type Transaction } from "../db/client";
import {
  endDetoursOfPass,
  getHistory,
  listActiveDetours,
  withLearnerLock,
} from "../db/queries/detours";
import {
  getAttempt,
  getLatestDifficulty,
  getPrivateExercise,
  getProgress,
  insertAddedExercises,
  insertAttempt,
  listPrompts,
  type PrivateExercise,
  updateDisputedAttempt,
} from "../db/queries/exercises";
import { getConcept } from "../db/queries/graph";
import {
  listCoreLessons,
  markLearning,
  touchSession,
} from "../db/queries/lessons";
import { updateMastery } from "../db/queries/motivation";
import { LEARNER_ID } from "../domain/constants";
import {
  type AttemptFeedback,
  type ExerciseProgress,
  canReopen,
  gradeByCode,
  isBlankAnswer,
  isCodeGraded,
  NO_PROGRESS,
  PASS_SCORE,
  scoreItems,
  settleDispute,
  toGradedItems,
} from "../domain/grading";
import {
  PRACTICE_COUNT,
  type PracticeLevel,
  targetDifficulty,
} from "../domain/practice";
import { runTask } from "../llm/run";
import type { TaskInput } from "../llm/tasks";
import { clock, type Overrides, readDay } from "./lessons";
import { writeVerifiedExercises } from "./verified-exercises";

/** A problem that the learner can fix. Its message is safe to show. */
export class InputError extends Error {
  override name = "InputError";
}

const DEFAULT_DIFFICULTY = 3;

export async function requireExercise(db: Db, id: string): Promise<PrivateExercise> {
  const exercise = await getPrivateExercise(db, id);
  if (!exercise) {
    throw new InputError("This exercise no longer exists.");
  }
  return exercise;
}

export async function readProgress(
  db: Db,
  exerciseId: string,
  now: Date,
): Promise<ExerciseProgress> {
  const progress = await getProgress(db, LEARNER_ID, [exerciseId], now);
  return progress[exerciseId] ?? NO_PROGRESS;
}

type GradableExercise = Pick<
  PrivateExercise,
  "id" | "kind" | "prompt" | "options" | "answerKey" | "rubric"
>;

const toGradeInput = (
  { id, kind, prompt, options, answerKey, rubric }: GradableExercise,
  answer: string,
): TaskInput<"gradeAnswer"> => ({
  exercise: { key: id, kind, prompt, options },
  solution: answerKey.solution,
  rubric,
  answer,
});

/** Grades an answer without saving it. Only formulas and text need a model. */
export async function gradeAnswer(
  exercise: GradableExercise,
  answer: string,
  run: typeof runTask,
): Promise<{ score: number; feedback: AttemptFeedback }> {
  const { kind, answerKey, rubric } = exercise;
  if (isCodeGraded(kind)) {
    const correct = gradeByCode(kind, answerKey, answer);
    if (correct === null) {
      throw new InputError(
        kind === "numeric"
          ? "Enter one number, such as 12, -0.5 or 2/3."
          : "Choose one of the options.",
      );
    }
    return {
      score: correct ? 1 : 0,
      feedback: {
        feedback: correct
          ? "Correct."
          : "Not quite. Take a hint or look at the lesson again, then try another answer.",
        items: [],
        blank: false,
        dispute: null,
        revises: null,
      },
    };
  }
  if (isBlankAnswer(answer)) {
    // Without the rubric items, because they would outline the solution.
    return {
      score: 0,
      feedback: {
        feedback:
          "This answer is blank, so it scores 0. Write down anything you know, even one definition, or take a hint.",
        items: [],
        blank: true,
        dispute: null,
        revises: null,
      },
    };
  }
  const { items: marks, feedback } = await run(
    "gradeAnswer",
    toGradeInput(exercise, answer),
  );
  const items = toGradedItems(rubric, marks);
  return {
    score: scoreItems(items),
    feedback: { feedback, items, blank: false, dispute: null, revises: null },
  };
}

type Submission = {
  exerciseId: string;
  answer: string;
  hintsUsed: number;
  /** The newest row that the learner saw. Without it, nothing is a repeat. */
  seen?: string | null;
  /** The graded attempt this submission reopens. Null for a new try. */
  revises?: string | null;
};

/**
 * Whether the same answer was saved after the learner last saw the history. That
 * is a double submit or a second tab, and it must not count as another miss.
 */
async function isRepeat(
  db: Db | Transaction,
  { exerciseId, answer, seen }: Submission,
): Promise<boolean> {
  if (seen === undefined) {
    return false;
  }
  const history = await getHistory(db, LEARNER_ID, exerciseId);
  const unseen = history.slice(history.findIndex(({ id }) => id === seen) + 1);
  return unseen.some((row) => row.score !== null && row.answer === answer);
}

const waitsForDetour = async (db: Db | Transaction, exerciseId: string) =>
  (await listActiveDetours(db, LEARNER_ID)).some(
    (detour) => detour.exerciseId === exerciseId,
  );

/** A reopen must name the latest graded attempt of an exercise that allows it. */
async function requireRevision(
  db: Db | Transaction,
  exercise: PrivateExercise,
  revises: string | null,
): Promise<string | null> {
  if (revises === null) {
    return null;
  }
  if (!canReopen(exercise.kind)) {
    throw new InputError("This answer cannot be reopened.");
  }
  const latest = (await getHistory(db, LEARNER_ID, exercise.id)).findLast(
    ({ score }) => score !== null,
  );
  if (!latest || latest.id !== revises) {
    throw new InputError("This answer can no longer be edited. Reload the page.");
  }
  return revises;
}

/** Grades an answer and saves it. Nothing is saved when grading fails. */
export async function submitAttempt(
  input: Submission,
  { db = getDb(), run = runTask, now = clock }: Overrides = {},
): Promise<ExerciseProgress> {
  const exercise = await requireExercise(db, input.exerciseId);
  const paused = new InputError(
    "This exercise waits for your side quest. Reload the page to open it.",
  );
  if (await isRepeat(db, input)) {
    return readProgress(db, exercise.id, now());
  }
  if (await waitsForDetour(db, exercise.id)) {
    throw paused;
  }
  const revises = await requireRevision(db, exercise, input.revises ?? null);
  const graded = await gradeAnswer(exercise, input.answer, run);
  const score = graded.score;
  const feedback = { ...graded.feedback, revises };
  const passed = score >= PASS_SCORE;
  const ending = await readEnding(db, now());
  await withLearnerLock(db, LEARNER_ID, async (tx) => {
    if (await isRepeat(tx, input)) {
      return;
    }
    // A pass is kept, because then the learner does not need the detour.
    if (!passed && (await waitsForDetour(tx, exercise.id))) {
      throw paused;
    }
    await requireRevision(tx, exercise, revises);
    await insertAttempt(tx, {
      learnerId: LEARNER_ID,
      exerciseId: exercise.id,
      answerSource: input.answer,
      score,
      feedback,
      hintsUsed: Math.min(input.hintsUsed, exercise.hints.length),
    });
    if (exercise.conceptId) {
      await markLearning(tx, LEARNER_ID, exercise.conceptId);
    }
    if (exercise.lessonId) {
      await touchSession(tx, LEARNER_ID, exercise.lessonId, ending.now);
    }
    if (passed) {
      await endDetoursOfPass(tx, exercise, ending);
    }
    if (exercise.conceptId) {
      await updateMastery(tx, LEARNER_ID, exercise.conceptId, ending.now);
    }
  });
  return readProgress(db, exercise.id, now());
}

const readEnding = async (db: Db, now: Date) => ({
  learnerId: LEARNER_ID,
  now,
  localDate: await readDay(db, now),
});

/** Grades an attempt again with the verifier model. Each attempt allows one. */
export async function disputeAttempt(
  input: { attemptId: string; objection: string | null },
  { db = getDb(), run = runTask, now = clock }: Overrides = {},
): Promise<ExerciseProgress> {
  const attempt = await getAttempt(db, LEARNER_ID, input.attemptId);
  if (!attempt?.feedback || attempt.score === null) {
    throw new InputError("This attempt no longer exists.");
  }
  const { feedback: first, score, answerSource } = attempt;
  const exercise = await requireExercise(db, attempt.exerciseId);
  if (first.dispute || first.blank || first.items.length === 0) {
    throw new InputError("This grade cannot be disputed.");
  }

  const second = await run("regradeAnswer", {
    ...toGradeInput(exercise, answerSource),
    firstGrade: first.items.map(({ rubricId, met, evidence }) => ({
      rubricId,
      met,
      evidence,
    })),
    objection: input.objection,
  });
  const { items, changed } = settleDispute(
    first.items,
    second.items,
    answerSource,
  );
  const settled = scoreItems(items);
  const ending = await readEnding(db, now());
  await withLearnerLock(db, LEARNER_ID, async (tx) => {
    const saved = await updateDisputedAttempt(tx, attempt.id, settled, {
      feedback: changed ? second.feedback : first.feedback,
      items,
      blank: false,
      dispute: { changed, originalScore: score, originalItems: first.items },
      revises: first.revises ?? null,
    });
    if (!saved) {
      return;
    }
    if (settled >= PASS_SCORE) {
      await endDetoursOfPass(tx, exercise, ending);
    }
    if (exercise.conceptId) {
      await updateMastery(tx, LEARNER_ID, exercise.conceptId, ending.now);
    }
  });
  return readProgress(db, exercise.id, now());
}

export async function openHint(
  input: { exerciseId: string; index: number },
  { db = getDb() }: Overrides = {},
): Promise<string> {
  const hint = (await requireExercise(db, input.exerciseId)).hints[input.index];
  if (hint === undefined) {
    throw new InputError("There are no more hints.");
  }
  return hint;
}

/** The worked solution, after the learner passed or missed twice. */
export async function openSolution(
  exerciseId: string,
  { db = getDb(), now = clock }: Overrides = {},
): Promise<string> {
  if (!(await readProgress(db, exerciseId, now())).canOpenSolution) {
    throw new InputError("The solution opens after you pass or try twice.");
  }
  return (await requireExercise(db, exerciseId)).answerKey.solution;
}

export const practiceObjective = (title: string) =>
  `Use the definition and the main results of ${title}.`;

/** Writes and verifies more exercises. Returns how many were added. */
export async function addExercises(
  input: { conceptId: string; level: PracticeLevel; focus: string | null },
  { db = getDb(), run = runTask }: Overrides = {},
): Promise<number> {
  const concept = await getConcept(db, LEARNER_ID, input.conceptId);
  if (!concept) {
    throw new InputError("This concept no longer exists.");
  }
  const [plan, avoid, latest] = await Promise.all([
    listCoreLessons(db, concept.id),
    listPrompts(db, concept.id),
    getLatestDifficulty(db, LEARNER_ID, concept.id),
  ]);
  const { title, summary, level } = concept;
  const result = await writeVerifiedExercises(
    {
      concept: { title, summary, level },
      objective:
        plan.map(({ objective }) => objective).join("\n") ||
        practiceObjective(title),
      cards: null,
      quickChecks: 0,
      core: 0,
      practice: PRACTICE_COUNT,
      difficulty: targetDifficulty(latest ?? DEFAULT_DIFFICULTY, input.level),
      focus: input.focus,
      variantOf: null,
      avoid,
    },
    run,
  );
  const exercises = result?.exercises ?? [];
  if (exercises.length > 0) {
    await insertAddedExercises(db, concept.id, exercises);
  }
  return exercises.length;
}
