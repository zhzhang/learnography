import { isCodeGraded, isWithin } from "../domain/grading";
import { countWords, MAX_LESSON_WORDS } from "../llm/tasks/shared";
import {
  applyCorrections,
  type StoredCards,
  toSections,
} from "../domain/lesson";
import type { runTask } from "../llm/run";
import type { TaskInput, TaskOutput } from "../llm/tasks";
import type { ExercisePrompt } from "../llm/tasks/shared";
import type {
  Exercise,
  RejectedExercise,
} from "../llm/tasks/write-exercises";

type Run = typeof runTask;
type Solution = TaskOutput<"verifyLesson">["solutions"][number];

type Request = Omit<TaskInput<"writeExercises">, "cards" | "replace"> & {
  /** Null for exercises outside a lesson. */
  cards: StoredCards | null;
  /** Exercises to write again. Empty on the first call. */
  replace?: RejectedExercise[];
  /** Write once. A variant that must be replaced sets this. */
  once?: boolean;
};

export type VerifiedExercises = {
  /** With the verifier's corrections. */
  cards: StoredCards | null;
  exercises: Exercise[];
  dropped: RejectedExercise[];
};

/** The first version and one replacement. */
const MAX_ROUNDS = 2;

/** The fields that the verifier may see. It must not see the answer key. */
const toPrompt = ({
  key,
  kind,
  prompt,
  options,
}: Exercise): ExercisePrompt => ({ key, kind, prompt, options });

/**
 * Compares the answer key with an independent solution. Returns what disagrees,
 * or null.
 */
async function findMismatch(
  exercise: Exercise,
  solution: Solution,
  run: Run,
): Promise<string | null> {
  const { kind, answerKey, rubric } = exercise;
  if (solution.problem !== null) {
    return solution.problem;
  }
  if (!isCodeGraded(kind)) {
    // A correct solution that loses points shows a wrong key or an unfair rubric.
    const { items } = await run("gradeAnswer", {
      exercise: toPrompt(exercise),
      solution: answerKey.solution,
      rubric,
      answer: solution.solution,
    });
    const missed = items.filter(({ met }) => !met);
    return missed.length === 0
      ? null
      : `The independent solution did not meet ${missed
          .map(({ rubricId, evidence }) => `"${rubricId}" (${evidence})`)
          .join(", ")}. The solution was:\n${solution.solution}`;
  }
  const agrees =
    kind === "multiple_choice"
      ? solution.correctOption === answerKey.correctOption
      : solution.numericValue !== null &&
        answerKey.numericValue !== null &&
        isWithin(
          solution.numericValue,
          answerKey.numericValue,
          answerKey.tolerance ?? 0,
        );
  return agrees
    ? null
    : `The independent solution has a different answer:\n${solution.solution}`;
}

/**
 * Writes exercises and has the verifier check them, together with the cards. An
 * exercise whose answer key the verifier disagrees with is written again once,
 * then dropped. One that is correct but weak is also written again once, and the
 * first version stays when the second is wrong. `onProgress` runs between model
 * calls, and false stops the work.
 */
export async function writeVerifiedExercises(
  { cards: original, replace: again, once, ...request }: Request,
  run: Run,
  onProgress: () => Promise<boolean> = async () => true,
): Promise<VerifiedExercises | null> {
  let cards = original;
  let replace: RejectedExercise[] = again ?? [];
  const exercises: Exercise[] = [];
  const weak = new Map<string, Exercise>();
  const rounds = once ? 1 : MAX_ROUNDS;

  for (let round = 1; round <= rounds; round += 1) {
    const { exercises: written } = await run("writeExercises", {
      ...request,
      cards: cards?.cards.map(({ title, body }) => ({ title, body })) ?? null,
      replace,
    });
    if (!(await onProgress())) {
      return null;
    }

    const { cardErrors, solutions } = await run("verifyLesson", {
      concept: request.concept,
      cards: cards ? toSections(cards) : [],
      exercises: written.map(toPrompt),
      maxWords: MAX_LESSON_WORDS - countWords(cards?.nextPreview ?? ""),
    });
    if (!(await onProgress())) {
      return null;
    }
    cards = cards && applyCorrections(cards, cardErrors);

    const solutionOf = ({ key }: Exercise) =>
      solutions.find((solution) => solution.key === key)!;
    const mismatches = await Promise.all(
      written.map((exercise) =>
        findMismatch(exercise, solutionOf(exercise), run),
      ),
    );
    if (!(await onProgress())) {
      return null;
    }
    replace = [];
    for (const [i, exercise] of written.entries()) {
      const { key, kind, prompt, afterCard } = exercise;
      const mismatch = mismatches[i];
      const weakness = solutionOf(exercise).weakness;
      if (mismatch === null && (weakness === null || round === rounds)) {
        exercises.push(exercise);
        continue;
      }
      if (mismatch === null) {
        weak.set(key, exercise);
      }
      const problem = mismatch ?? weakness!;
      const first = weak.get(key);
      if (round === rounds && first) {
        exercises.push(first);
      } else {
        console.warn(`The verifier rejected exercise "${key}": ${problem}`);
        replace.push({ key, kind, prompt, afterCard, problem });
      }
    }
    if (replace.length === 0) {
      break;
    }
  }
  return { cards, exercises, dropped: replace };
}
