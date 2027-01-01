import { z } from "zod";
import {
  asJson,
  conceptContext,
  defineTask,
  findDuplicates,
  FORMAT_RULES,
  MAX_LESSON_WORDS,
  SCOPE_RULES,
} from "./shared";

export const planLessons = defineTask({
  role: "teacher",
  input: z.object({
    concept: conceptContext,
    prerequisites: z.array(z.string()),
    background: z.string(),
  }),
  output: z.object({
    essentials: z
      .array(z.string().min(1))
      .min(1)
      .describe(
        "The definition or statement, the facts and the non-example of this concept itself that nobody can leave out. Be brief.",
      ),
    whyNotFewer: z
      .string()
      .describe(
        "For each lesson after the first: which essentials do not fit into the lesson before it. Empty for one lesson.",
      ),
    objectives: z
      .array(z.string().min(1))
      .min(1)
      .max(6)
      .describe("One objective per lesson, in teaching order."),
  }),
  instructions: `You plan the 10-minute lessons that teach one STEM concept rigorously.

- Plan lessons on the concept itself. Other concepts have lessons of their own.
- Use the fewest lessons that cover the concept rigorously. Start with one lesson. Add another only when the essentials do not fit, and name them in "whyNotFewer".
- A lesson holds more than one idea: it has 3 to 5 cards and up to ${MAX_LESSON_WORDS} words. That is room for a definition with its failing case, a basic property or two with proofs, and examples.
- One lesson is normal. Two or three are for a long definition, construction or proof. The maximum of 6 is for a theorem with several long proofs.
- Merge two objectives when one definition or one idea answers both, for example a rule and its use in an equation.
- A named identity, theorem, lemma, inequality, transform or algorithm other than the concept is not an essential, even when it is central or usually taught in the same chapter. No objective states it, proves it or has it as its point. An objective may use a prerequisite by name.
- When the concept is itself a theorem or an identity, its lessons state it with every hypothesis, prove it or label the proof as left out, and show why the hypotheses are needed.
- Leave out applications and further properties.
- Each objective is one thing the learner can do afterwards and that one exercise can test.
- Start each objective with a verb such as "State", "Decide", "Compute" or "Prove". The learner sees it as the title of the lesson, so keep it to one sentence.
- Together the lessons must cover every essential: the full definition or statement, what is needed to use it, and a non-example.
- Do not plan lessons on the prerequisites.

${SCOPE_RULES}

${FORMAT_RULES}`,
  prompt: ({ concept, prerequisites, background }) =>
    `Concept:\n${asJson(concept)}\n\nPrerequisites the learner can look up:\n${asJson(prerequisites)}\n\nLearner's background:\n${background || "Not given."}`,
  verbatim: ["essentials", "whyNotFewer"],
  check: ({ objectives, whyNotFewer }) => [
    ...findDuplicates(objectives).map(
      (objective) => `objectives: "${objective}" appears twice`,
    ),
    ...(objectives.length > 1 && !whyNotFewer.trim()
      ? ["whyNotFewer: say why one lesson is not enough, or plan one"]
      : []),
  ],
});
