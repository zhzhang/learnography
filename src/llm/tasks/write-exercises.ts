import { z } from "zod";
import {
  answerKey,
  asJson,
  conceptContext,
  defineTask,
  exercisePrompt,
  findDuplicates,
  FORMAT_RULES,
  rubricItem,
} from "./shared";

const exercise = exercisePrompt.extend({
  afterCard: z
    .int()
    .nullable()
    .describe("For a quick check, the 0-based card it follows. Otherwise null."),
  difficulty: z.int().min(1).max(5).describe("1 is easiest, 5 is hardest."),
  hints: z.array(z.string()).describe("From a nudge to nearly the full idea."),
  answerKey,
  rubric: z
    .array(rubricItem)
    .describe("Empty for multiple_choice and numeric, which code grades."),
});
export type Exercise = z.infer<typeof exercise>;

const CODE_GRADED = ["multiple_choice", "numeric"];

function checkExercise(exercise: Exercise, path: string): string[] {
  const { kind, options, answerKey, rubric } = exercise;
  const issues: string[] = [];

  if (kind === "multiple_choice") {
    const { correctOption } = answerKey;
    if (!options || options.length < 2 || options.length > 6) {
      issues.push(`${path}.options: multiple_choice needs 2 to 6 options`);
    } else if (correctOption === null || !(correctOption in options)) {
      issues.push(`${path}.answerKey.correctOption: must index an option`);
    }
  } else if (options !== null) {
    issues.push(`${path}.options: must be null for ${kind}`);
  }

  if (
    kind === "numeric" &&
    (answerKey.numericValue === null ||
      answerKey.tolerance === null ||
      answerKey.tolerance < 0)
  ) {
    issues.push(
      `${path}.answerKey: numeric needs numericValue and a tolerance of 0 or more`,
    );
  }

  if (!CODE_GRADED.includes(kind) && rubric.length === 0) {
    issues.push(`${path}.rubric: ${kind} needs at least one item`);
  }
  for (const id of findDuplicates(rubric.map((item) => item.id))) {
    issues.push(`${path}.rubric: "${id}" appears twice`);
  }
  return issues;
}

export const writeExercises = defineTask({
  role: "teacher",
  input: z.object({
    concept: conceptContext,
    objective: z.string(),
    /** What the learner has read. Null for exercises outside a lesson. */
    cards: z
      .array(z.object({ title: z.string(), body: z.string() }))
      .nullable(),
    /** What to write, for example "2 quick checks and 1 core exercise". */
    request: z.string().min(1),
    /** Prompts that must not be repeated. */
    avoid: z.array(z.string()),
  }),
  output: z.object({ exercises: z.array(exercise).min(1) }),
  instructions: `You write exercises for a STEM lesson, with answer keys and rubrics.

- Every exercise must be solvable from the lesson and its prerequisites, and must have one defensible answer.
- A quick check is multiple_choice or numeric and takes under a minute. A core exercise is formula, short_answer or proof.
- Solve each exercise yourself and put the full worked solution in the answer key.
- Each rubric item is one independent step that a grader can mark as met or not met. Do not take points for notation or style.
- The learner answers in Typst, so never ask for LaTeX.

${FORMAT_RULES}`,
  prompt: (input) => asJson(input),
  check: ({ exercises }, { cards }) => [
    ...findDuplicates(exercises.map((exercise) => exercise.key)).map(
      (key) => `exercises: key "${key}" appears twice`,
    ),
    ...exercises.flatMap((exercise, i) => checkExercise(exercise, `exercises[${i}]`)),
    ...exercises.flatMap(({ afterCard }, i) =>
      afterCard !== null && !(afterCard in (cards ?? []))
        ? [`exercises[${i}].afterCard: there is no card ${afterCard}`]
        : [],
    ),
  ],
});
