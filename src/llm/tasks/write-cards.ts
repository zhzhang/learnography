import { z } from "zod";
import {
  asJson,
  conceptContext,
  countWords,
  defineTask,
  DRAFT_WORDS,
  FORMAT_RULES,
  LEVEL_GUIDE,
  MAX_DRAFT_WORDS,
  RIGOR_RULES,
} from "./shared";

const lessonCards = z.object({
  hook: z.string().min(1).describe("Why this matters, in 2 or 3 sentences."),
  cards: z
    .array(z.object({ title: z.string().min(1), body: z.string().min(1) }))
    .min(3)
    .max(5),
  recap: z.string().min(1),
  nextPreview: z
    .string()
    .nullable()
    .describe("One sentence on the next lesson, or null when there is none."),
});
export type LessonCards = z.infer<typeof lessonCards>;

export const writeCards = defineTask({
  role: "teacher",
  input: z.object({
    concept: conceptContext,
    /** Titles of concepts that the reader knows. */
    prerequisites: z.array(z.string()),
    objective: z.string(),
    earlierObjectives: z.array(z.string()),
    nextObjective: z.string().nullable(),
    background: z.string(),
    /** For a detour: what the learner got stuck on. */
    gap: z.string().nullable(),
  }),
  output: lessonCards,
  instructions: `You write one 10-minute lesson for a STEM learner who wants full rigor in small steps.

- Teach only the given objective.
- Write a hook, then 3 to 5 short cards, a recap, and a preview of the next lesson. Each card makes one point.
- Aim for 550 words in total and never exceed ${DRAFT_WORDS}, where a formula counts as one word. A reviewer needs the rest of the space. Prefer one example fewer to clipped sentences.
- Introduce as few definitions as the objective allows, because each one also needs a failing case. When space is short, leave out an extra example before you leave out a definition, a hypothesis, a label or a failing case.
- The reader knows the listed prerequisites. Do not teach them again.
- Build on the earlier objectives instead of repeating them.
- Do not include exercises or questions to answer. They are written separately.

${RIGOR_RULES}

Before you answer, go through your draft once for each rigor rule. List for yourself every term, every definition and every fact that a proof uses, and fix what is missing.

${FORMAT_RULES}`,
  prompt: ({ gap, ...lesson }) =>
    `The level of the concept:\n${LEVEL_GUIDE[lesson.concept.level]}\n\nLesson:\n${asJson(lesson)}${gap ? `\n\nThis lesson is a detour that must close this gap:\n${gap}` : ""}`,
  check: ({ hook, cards, recap, nextPreview }) => {
    const text = [
      hook,
      ...cards.flatMap((card) => [card.title, card.body]),
      recap,
      nextPreview ?? "",
    ].join(" ");
    const words = countWords(text);
    return words > MAX_DRAFT_WORDS
      ? [`The lesson has ${words} words. The limit is ${DRAFT_WORDS}.`]
      : [];
  },
});
