import { z } from "zod";
import {
  asJson,
  conceptContext,
  defineTask,
  FORMAT_RULES,
  LEVEL_GUIDE,
} from "./shared";
import { VISUAL_FORMAT } from "./visuals";

const cardIndex = z.int().describe("0-based index of the card.");

/**
 * The verifier fills this in before it reports findings. Going through the terms
 * and facts one by one finds gaps that a general reading misses.
 */
const checklist = z.object({
  terms: z
    .array(
      z.object({
        term: z.string().min(1),
        card: cardIndex,
        status: z.enum(["explained", "known", "gap"]),
      }),
    )
    .min(1),
  claims: z
    .array(
      z.object({
        claim: z.string().min(1).describe("The claim in a few words."),
        card: cardIndex,
        status: z.enum(["proved", "labelled", "known", "gap", "false"]),
      }),
    )
    .min(1),
});

const finding = z.object({
  card: cardIndex,
  kind: z.enum([
    "false",
    "undefined",
    "unlabelled",
    "explained_later",
    "no_failing_case",
  ]),
  subject: z.string().min(1).describe("Only the term or the fact itself."),
  impact: z
    .string()
    .describe(
      "What a reader at this level would get wrong or could not follow. Be brief.",
    ),
  blocks: z
    .boolean()
    .describe("Whether that reader is misled or cannot follow the lesson."),
  problem: z
    .string()
    .min(1)
    .describe(
      "What was wrong or missing, in one sentence that the learner reads.",
    ),
  edits: z
    .array(
      z.object({
        find: z
          .string()
          .describe("Copied character by character from the body of the card."),
        replace: z.string(),
      }),
    )
    .describe("The smallest edits that fix it, all in the same card."),
});
export type Finding = z.infer<typeof finding>;

/** Finds what is wrong or missing in the cards. Code decides what to apply. */
export const verifyCards = defineTask({
  role: "verifier",
  input: z.object({
    concept: conceptContext,
    prerequisites: z.array(z.string()),
    objective: z.string(),
    earlierObjectives: z.array(z.string()),
    cards: z.array(z.object({ title: z.string(), body: z.string() })),
    /** How many words the edits can add before the lesson is too long. */
    spareWords: z.int(),
  }),
  output: z.object({
    checklist,
    findings: z.array(finding).describe("Empty when nothing needs a change."),
  }),
  instructions: `You check the cards of a STEM lesson that another author wrote. The first and the last card are the introduction and the recap. Hold them to the same standard of truth.

Judge as the reader: a learner at the level of the concept who knows the listed prerequisites, everything that is usually taught before them, and the earlier lessons. Most lessons need few changes or none. A correct lesson that you leave alone is a good result.

A lesson teaches one topic and names other topics instead of teaching them. A named result other than the concept, stated correctly and labelled as stated without proof, is "labelled": never ask for its proof or for more teaching of it. A one-sentence reminder of another topic needs no failing case. A pointer to a topic that no definition, theorem or proof here rests on needs no explanation. A wrong statement about another topic is still "false".

First the checklist. It is a working list, so keep each entry to a few words.
- Terms: each technical term, symbol, named object and informal name that a definition, theorem or proof uses. "explained": the lesson says what it means. "known": the reader knows it. "gap": neither. A property that the lesson defines, tests or proves is never "known", not even under a second name.
- Claims: each theorem, each general statement, also in the introduction and the recap, and each fact that a proof or an example rests on. "proved", "labelled" (the lesson says that it is stated without proof), "known" (the reader uses it without a second thought, or can check it in one line), "gap" (it needs a proof or a label), or "false" (not true as written, or true only under a condition that is not named).

A visual makes claims too: its title, its "alt", and what its numbers and expressions draw. Work out a few values. A visual that shows something else than the text says, or that is given as a proof, is "false". A missing visual is not a finding.

Then the findings, one per gap. Choose the kind:
- "false": a statement, definition or proof step that is wrong as written, including a missing hypothesis. Be certain, and check it with a concrete case. Wording that is only informal is not false.
- "undefined": a term or symbol that the lesson never explains.
- "unlabelled": a fact that needs a proof or a label.
- "explained_later": the lesson uses a word, for example in the introduction, and explains it in a later card.
- "no_failing_case": a definition without a non-example.

Set "blocks" from "impact". It is true only when this reader would understand something wrong, or could not tell whether a proof is complete. It is false when a more careful author might add something, but the reader loses nothing. Do not report a style preference.

Edits:
- "find" is the shortest passage that is enough, and it must occur only once in the body of that card. Copy it exactly, and do not start or end inside a formula. To insert text, find the words next to it and repeat them in "replace".
- "replace" fixes the problem and changes nothing else. An edit usually adds fewer than 15 words. Do not rewrite a paragraph that one clause can fix.
- An edit must be at least as exact as the text it replaces, and it must read as part of the lesson.
- To correct a visual, find the wrong value together with its field name, and keep the JSON valid. When no small edit makes it right, find the whole block, with both fences, and leave "replace" empty. Also correct the sentences that refer to it. Never add a visual, and never put an edit across only one of its fences.
- Two edits must not overlap. When one clause closes two gaps, report one finding.
- All edits for "false" and blocking findings together may add at most spareWords words, where a formula counts as one word. Shorten a repetition in the same card when you need room.

${VISUAL_FORMAT}

${FORMAT_RULES}`,
  prompt: ({ concept, ...input }) =>
    `The level of the concept:\n${LEVEL_GUIDE[concept.level]}\n\nLesson:\n${asJson({ concept, ...input })}`,
  // Quotes and parts of a card can cut a formula. Code checks the edited card.
  verbatim: ["term", "claim", "subject", "impact", "find", "replace"],
  check: ({ findings }, { cards }) =>
    findings.flatMap(({ card }, i) =>
      card in cards ? [] : [`findings[${i}].card: there is no card ${card}`],
    ),
});
