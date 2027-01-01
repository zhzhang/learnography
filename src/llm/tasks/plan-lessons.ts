import { z } from "zod";
import {
  asJson,
  conceptContext,
  defineTask,
  findDuplicates,
  FORMAT_RULES,
} from "./shared";

export const planLessons = defineTask({
  role: "teacher",
  input: z.object({
    concept: conceptContext,
    prerequisites: z.array(z.string()),
    background: z.string(),
  }),
  output: z.object({
    objectives: z
      .array(z.string().min(1))
      .min(1)
      .max(6)
      .describe("One objective per lesson, in teaching order."),
  }),
  instructions: `You plan the 10-minute lessons that teach one STEM concept rigorously.

- Use the fewest lessons that do not overfill a session. A simple concept needs one.
- Each objective is one thing the learner can do afterwards and that one exercise can test.
- Start each objective with a verb such as "State", "Decide", "Compute" or "Prove". The learner sees it as the title of the lesson, so keep it to one sentence.
- Together the lessons must cover the full definition, the central results and a non-example.
- Do not plan lessons on the prerequisites.

${FORMAT_RULES}`,
  prompt: ({ concept, prerequisites, background }) =>
    `Concept:\n${asJson(concept)}\n\nPrerequisites the learner can look up:\n${asJson(prerequisites)}\n\nLearner's background:\n${background || "Not given."}`,
  check: ({ objectives }) =>
    findDuplicates(objectives).map(
      (objective) => `objectives: "${objective}" appears twice`,
    ),
});
