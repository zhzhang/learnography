import { z } from "zod";
import {
  asJson,
  checkCoverage,
  conceptContext,
  defineTask,
  exercisePrompt,
  FORMAT_RULES,
} from "./shared";

/** Solves each exercise without its answer key. Code compares the two. */
export const solveExercises = defineTask({
  role: "verifier",
  // Strict, so that passing an answer key fails instead of reaching the model.
  input: z.object({
    concept: conceptContext,
    /** What the learner has read. Empty for exercises outside a lesson. */
    cards: z.array(z.object({ title: z.string(), body: z.string() })),
    exercises: z.array(exercisePrompt.strict()),
  }),
  output: z.object({
    solutions: z.array(
      z.object({
        key: z.string().describe("The key of the exercise."),
        solution: z.string().min(1),
        correctOption: z
          .int()
          .nullable()
          .describe("0-based index. Only for multiple_choice."),
        numericValue: z.number().nullable().describe("Only for numeric."),
        problem: z
          .string()
          .nullable()
          .describe("Why the exercise is ambiguous or unsolvable, or null."),
        weakness: z
          .string()
          .nullable()
          .describe("Why a valid exercise does not do its job, or null."),
      }),
    ),
  }),
  instructions: `You solve the exercises of a STEM lesson that another author wrote. Your solutions test the author's answer key, which you are not given.

- Solve every exercise yourself, from scratch. Write each solution in full, as a strong student would submit it, with every step that the prompt asks for.
- If an exercise is ambiguous or has no valid answer, say so in "problem".
- When there are cards, judge in "weakness" whether each exercise does its job. A multiple_choice or numeric exercise is a quick check: it is weak when it takes more than a minute, more than two short steps, or a technique that the cards do not use. Any exercise is weak when a card already answers it, or answers the same question with other numbers.
- Do not review the cards. Someone else does that.

${FORMAT_RULES}`,
  prompt: (input) => asJson(input),
  check: ({ solutions }, { exercises }) => {
    const kinds = new Map(exercises.map(({ key, kind }) => [key, kind]));
    return [
      ...checkCoverage(
        solutions.map(({ key }) => key),
        exercises.map(({ key }) => key),
        "solutions",
      ),
      ...solutions.flatMap(
        ({ key, problem, correctOption, numericValue }, i) => {
          if (problem !== null) {
            return [];
          }
          const kind = kinds.get(key);
          if (kind === "multiple_choice" && correctOption === null) {
            return [
              `solutions[${i}].correctOption: required for multiple_choice`,
            ];
          }
          if (kind === "numeric" && numericValue === null) {
            return [`solutions[${i}].numericValue: required for numeric`];
          }
          return [];
        },
      ),
    ];
  },
});
