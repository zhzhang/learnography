import { type Db, getDb } from "../db/client";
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
import { listCoreLessons } from "../db/queries/lessons";
import { LEARNER_ID } from "../domain/constants";
import {
  type AttemptFeedback,
  type ExerciseProgress,
  gradeByCode,
  isBlankAnswer,
  isCodeGraded,
  NO_PROGRESS,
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
import type { Overrides } from "./lessons";
import { writeVerifiedExercises } from "./verified-exercises";

/** A problem that the learner can fix. Its message is safe to show. */
export class InputError extends Error {
  override name = "InputError";
}

const DEFAULT_DIFFICULTY = 3;

async function requireExercise(db: Db, id: string): Promise<PrivateExercise> {
  const exercise = await getPrivateExercise(db, id);
  if (!exercise) {
    throw new InputError("This exercise no longer exists.");
  }
  return exercise;
}

async function readProgress(
  db: Db,
  exerciseId: string,
): Promise<ExerciseProgress> {
  const progress = await getProgress(db, LEARNER_ID, [exerciseId]);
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
    feedback: { feedback, items, blank: false, dispute: null },
  };
}

/** Grades an answer and saves it. Nothing is saved when grading fails. */
export async function submitAttempt(
  input: { exerciseId: string; answer: string; hintsUsed: number },
  { db = getDb(), run = runTask }: Overrides = {},
): Promise<ExerciseProgress> {
  const exercise = await requireExercise(db, input.exerciseId);
  const { score, feedback } = await gradeAnswer(exercise, input.answer, run);
  await insertAttempt(db, {
    learnerId: LEARNER_ID,
    exerciseId: exercise.id,
    answerSource: input.answer,
    score,
    feedback,
    hintsUsed: Math.min(input.hintsUsed, exercise.hints.length),
  });
  return readProgress(db, exercise.id);
}

/** Grades an attempt again with the verifier model. Each attempt allows one. */
export async function disputeAttempt(
  input: { attemptId: string; objection: string | null },
  { db = getDb(), run = runTask }: Overrides = {},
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
  await updateDisputedAttempt(db, attempt.id, scoreItems(items), {
    feedback: changed ? second.feedback : first.feedback,
    items,
    blank: false,
    dispute: { changed, originalScore: score, originalItems: first.items },
  });
  return readProgress(db, exercise.id);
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
  { db = getDb() }: Overrides = {},
): Promise<string> {
  if (!(await readProgress(db, exerciseId)).canOpenSolution) {
    throw new InputError("The solution opens after you pass or try twice.");
  }
  return (await requireExercise(db, exerciseId)).answerKey.solution;
}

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
        `Use the definition and the main results of ${title}.`,
      cards: null,
      quickChecks: 0,
      core: 0,
      practice: PRACTICE_COUNT,
      difficulty: targetDifficulty(latest ?? DEFAULT_DIFFICULTY, input.level),
      focus: input.focus,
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
