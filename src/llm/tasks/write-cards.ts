import { z } from "zod";
import {
  asJson,
  conceptContext,
  defineTask,
  FORMAT_RULES,
  RIGOR_RULES,
} from "./shared";

const MAX_WORDS = 700;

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

/** Counts each formula as one word. */
function countWords(text: string): number {
  return text
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g, " formula ")
    .split(/\s+/)
    .filter(Boolean).length;
}

export const writeCards = defineTask({
  role: "teacher",
  input: z.object({
    concept: conceptContext,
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
- Aim for 550 words in total and never exceed ${MAX_WORDS}.
- Build on the earlier objectives instead of repeating them.
- Do not include exercises or questions to answer. They are written separately.

${RIGOR_RULES}

${FORMAT_RULES}`,
  prompt: ({ gap, ...lesson }) =>
    `Lesson:\n${asJson(lesson)}${gap ? `\n\nThis lesson is a detour that must close this gap:\n${gap}` : ""}`,
  check: ({ hook, cards, recap, nextPreview }) => {
    const text = [
      hook,
      ...cards.flatMap((card) => [card.title, card.body]),
      recap,
      nextPreview ?? "",
    ].join(" ");
    const words = countWords(text);
    return words > MAX_WORDS
      ? [`The lesson has ${words} words. The limit is ${MAX_WORDS}.`]
      : [];
  },
});
