import { z } from "zod";
import {
  asJson,
  checkCoverage,
  conceptContext,
  defineTask,
  exercisePrompt,
  FORMAT_RULES,
  RIGOR_RULES,
} from "./shared";

export const verifyLesson = defineTask({
  role: "verifier",
  // Strict, so that passing an answer key fails instead of reaching the model.
  input: z.object({
    concept: conceptContext,
    cards: z.array(z.object({ title: z.string(), body: z.string() })),
    exercises: z.array(exercisePrompt.strict()),
  }),
  output: z.object({
    cardErrors: z
      .array(
        z.object({
          card: z.int().describe("0-based index of the card."),
          problem: z
            .string()
            .min(1)
            .describe("What was wrong, in one sentence that the learner reads."),
          replacement: z.string().min(1).describe("The whole corrected body."),
        }),
      )
      .describe("Empty when every card is correct."),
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
      }),
    ),
  }),
  instructions: `You check a STEM lesson that another author wrote.

- Report a card only for a mathematical or factual error, a missing hypothesis, an undefined symbol, or an unproved theorem without a label. Do not report style.
- The first and the last card are the introduction and the recap. Hold them to the same standard.
- A replacement keeps what was right, stays as short as the original, and contains no comments about the change.
- Solve every exercise yourself, from scratch. You are not given the answer key. Write each solution in full, as a strong student would submit it, with every step that the prompt asks for.
- If an exercise is ambiguous or has no valid answer, say so in "problem".

${RIGOR_RULES}

${FORMAT_RULES}`,
  prompt: (input) => asJson(input),
  check: ({ cardErrors, solutions }, { cards, exercises }) => {
    const kinds = new Map(exercises.map(({ key, kind }) => [key, kind]));
    return [
      ...cardErrors.flatMap(({ card }, i) =>
        card in cards ? [] : [`cardErrors[${i}].card: there is no card ${card}`],
      ),
      ...checkCoverage(
        solutions.map(({ key }) => key),
        exercises.map(({ key }) => key),
        "solutions",
      ),
      ...solutions.flatMap(({ key, problem, correctOption, numericValue }, i) => {
        if (problem !== null) {
          return [];
        }
        const kind = kinds.get(key);
        if (kind === "multiple_choice" && correctOption === null) {
          return [`solutions[${i}].correctOption: required for multiple_choice`];
        }
        if (kind === "numeric" && numericValue === null) {
          return [`solutions[${i}].numericValue: required for numeric`];
        }
        return [];
      }),
    ];
  },
});
