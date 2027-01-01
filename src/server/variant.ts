import type { StoredCards } from "../domain/lesson";
import type { runTask } from "../llm/run";
import type { TaskInput } from "../llm/tasks";
import { variantMatches } from "../llm/tasks/compare-variant";
import type { Exercise, RejectedExercise } from "../llm/tasks/write-exercises";
import { writeVerifiedExercises } from "./verified-exercises";

type Run = typeof runTask;

export type VariantSource = {
  concept: TaskInput<"writeExercises">["concept"];
  objective: string;
  difficulty: number;
  original: Pick<
    Exercise,
    "kind" | "prompt" | "options" | "answerKey" | "rubric"
  >;
  lesson: { objective: string; cards: StoredCards } | null;
  prerequisites: TaskInput<"compareVariant">["prerequisites"];
  avoid: string[];
};

const keyed = ({
  kind,
  prompt,
  options,
  answerKey,
  rubric,
}: Pick<Exercise, "kind" | "prompt" | "options" | "answerKey" | "rubric">) => ({
  kind,
  prompt,
  options,
  solution: answerKey.solution,
  rubric,
});

/**
 * Writes a variant, checks its key, then compares it with the original. A
 * variant that is not the same exercise is written once more, with the reason.
 * Null means the learner should keep the original. `onProgress` runs between
 * model calls, and false stops the work.
 */
export async function writeCheckedVariant(
  source: VariantSource,
  run: Run,
  onProgress: () => Promise<boolean> = async () => true,
): Promise<Exercise | null> {
  const { concept, objective, difficulty, original, avoid } = source;
  const request = {
    concept,
    objective,
    cards: null,
    quickChecks: 0,
    core: source.lesson ? 1 : 0,
    practice: source.lesson ? 0 : 1,
    difficulty,
    focus: null,
    variantOf: { kind: original.kind, prompt: original.prompt },
    avoid,
  };

  let replace: RejectedExercise[] | undefined;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const result = await writeVerifiedExercises(
      { ...request, replace, once: replace !== undefined },
      run,
      onProgress,
    );
    if (!result) {
      return null;
    }
    const [variant] = result.exercises;
    if (!variant) {
      // The key check already wrote it again. The original stays.
      return null;
    }
    const verdict = await run("compareVariant", {
      concept,
      lesson: source.lesson && {
        objective: source.lesson.objective,
        cards: source.lesson.cards.cards.map(({ title, body }) => ({
          title,
          body,
        })),
      },
      prerequisites: source.prerequisites,
      original: keyed(original),
      variant: keyed(variant),
    });
    if (!(await onProgress())) {
      return null;
    }
    if (variantMatches(verdict)) {
      return variant;
    }
    const problem =
      verdict.problem ??
      "The variant is not the same exercise as the original.";
    console.warn(`The variant does not match the original: ${problem}`);
    if (attempt === 2) {
      return null;
    }
    replace = [
      {
        key: variant.key,
        kind: variant.kind,
        prompt: variant.prompt,
        afterCard: variant.afterCard,
        problem,
      },
    ];
  }
  return null;
}
