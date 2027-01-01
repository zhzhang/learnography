import { z } from "zod";
import { checkBodyVisuals } from "../../domain/visual";
import {
  asJson,
  checkCoverage,
  conceptContext,
  countWords,
  defineTask,
  FORMAT_RULES,
  LEVEL_GUIDE,
  RIGOR_RULES,
} from "./shared";
import { VISUAL_FORMAT } from "./visuals";

/** For corrections that do not work as small edits, which is rare. */
export const rewriteSections = defineTask({
  role: "teacher",
  input: z.object({
    concept: conceptContext,
    prerequisites: z.array(z.string()),
    objective: z.string(),
    cards: z.array(z.object({ title: z.string(), body: z.string() })),
    /** What to fix, by 0-based index of the card. */
    problems: z.array(
      z.object({
        card: z.int(),
        subject: z.string(),
        problem: z.string(),
        suggestion: z.string(),
      }),
    ),
    /** The limit for all cards together. */
    maxWords: z.int(),
  }),
  output: z.object({
    sections: z.array(
      z.object({
        card: z.int().describe("0-based index of the card."),
        body: z.string().min(1).describe("The whole new body."),
      }),
    ),
  }),
  instructions: `You correct some cards of a STEM lesson. A reviewer found the listed problems.

- Write a new body for each card that has a problem, and for no other card. Fix every problem of that card.
- Keep the rest of the card as it is, as far as the space allows. The other cards stay unchanged and must still fit.
- All cards together must stay within maxWords, where a formula counts as one word. To make room, shorten an extra example or a repetition, never a definition, a hypothesis or a proof step.
- The suggestions are the reviewer's own. They may be too long or not fit the text.
- Do not fix a problem by teaching another topic. When a step needs a named result other than the concept, state it in one sentence and label it.
- Keep each visual of a card that you rewrite, unless a problem is about it. Then correct it, or remove it together with the sentences that refer to it. Do not add one.
- Do not write about the change.

${RIGOR_RULES}

${VISUAL_FORMAT}

${FORMAT_RULES}`,
  prompt: ({ concept, ...input }) =>
    `The level of the concept:\n${LEVEL_GUIDE[concept.level]}\n\nLesson:\n${asJson({ concept, ...input })}`,
  check: ({ sections }, { cards, problems, maxWords }) => {
    const issues = checkCoverage(
      sections.map(({ card }) => String(card)),
      [...new Set(problems.map(({ card }) => String(card)))],
      "sections",
    );
    const words = cards.reduce((sum, { title, body }, i) => {
      const section = sections.find(({ card }) => card === i);
      return sum + countWords(`${title} ${section?.body ?? body}`);
    }, 0);
    return [
      ...issues,
      ...(words > maxWords
        ? [
            `sections: the cards have ${words} words together. The limit is ${maxWords}.`,
          ]
        : []),
      ...sections.flatMap(({ card, body }) =>
        checkBodyVisuals(body, `sections[${card}]`),
      ),
    ];
  },
});
