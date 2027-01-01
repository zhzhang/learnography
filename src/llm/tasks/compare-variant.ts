import { z } from "zod";
import {
  answerKey,
  asJson,
  conceptContext,
  defineTask,
  exercisePrompt,
  FORMAT_RULES,
  rubricItem,
} from "./shared";

/** The exercise as the comparison sees it, including the key. */
const keyed = exercisePrompt
  .pick({ kind: true, prompt: true, options: true })
  .extend({
    solution: answerKey.shape.solution,
    rubric: z.array(rubricItem),
  });

const verdict = z.object({
  sameIdea: z
    .boolean()
    .describe("True when both exercises test the same key idea."),
  sameSteps: z
    .boolean()
    .describe("True when both solutions need the same kinds of step."),
  sameLength: z
    .boolean()
    .describe(
      "True when the two solutions are about the same length. A solution about half again as long is not.",
    ),
  newConcepts: z
    .array(z.string())
    .describe(
      "Each concept the variant needs that the original exercise, its lesson and its prerequisites do not contain. Empty when there is none.",
    ),
  problem: z
    .string()
    .nullable()
    .describe(
      "Why the variant is not the same exercise, in one or two sentences the writer can use. Null when it is.",
    ),
});
export type VariantVerdict = z.infer<typeof verdict>;

/** True when the variant may be given to the learner. */
export const variantMatches = ({
  sameIdea,
  sameSteps,
  sameLength,
  newConcepts,
  problem,
}: VariantVerdict): boolean =>
  sameIdea &&
  sameSteps &&
  sameLength &&
  newConcepts.length === 0 &&
  problem === null;

export const compareVariant = defineTask({
  role: "verifier",
  input: z.object({
    concept: conceptContext,
    /** The lesson of the original exercise. Null for a practice exercise. */
    lesson: z
      .object({
        objective: z.string(),
        cards: z.array(z.object({ title: z.string(), body: z.string() })),
      })
      .nullable(),
    prerequisites: z.array(conceptContext),
    original: keyed,
    variant: keyed,
  }),
  output: verdict,
  instructions: `A learner failed an exercise and worked on the gap. On the way back they get a new version of that exercise. You check that the new version asks for the same work.

The learner has already read the lesson and its prerequisites. They should not meet a harder exercise, or a new idea, at this point.

Compare the original and the variant:
- Same key idea. Both ask the learner to use the same fact or definition.
- Same kinds of step. A step that the original solution does not need is a different exercise. Checking a new structure, producing an extra sequence, or working in a new norm or metric are examples.
- About the same length of solution. Count the steps a learner must write. A solution about half again as long is not the same length.
- No new concept. The variant may use only ideas that appear in the original exercise, its lesson or its prerequisites. A named construction that none of those mention is a new concept, even when a graduate reader would know it.

Only the objects, the numbers or the setting may change. A different object that needs the same steps is fine.

Set each flag on its own. List every new concept in "newConcepts". When any flag is false, or the list is not empty, "problem" says what to change. Otherwise "problem" is null.

${FORMAT_RULES}`,
  prompt: (input) => asJson(input),
  check: (output) => {
    const failed =
      !output.sameIdea ||
      !output.sameSteps ||
      !output.sameLength ||
      output.newConcepts.length > 0;
    if (failed && (output.problem === null || output.problem.trim() === "")) {
      return ["problem: say what to change, because the variant does not match"];
    }
    if (!failed && output.problem !== null) {
      return ["problem: must be null when the variant matches"];
    }
    return [];
  },
});
