import { z } from "zod";
import {
  asJson,
  checkCoverage,
  conceptContext,
  countWords,
  defineTask,
  exercisePrompt,
  findDuplicates,
  FORMAT_RULES,
  RIGOR_RULES,
} from "./shared";

const evidence = z
  .string()
  .describe(
    "The words of the card that show it, or what is missing. Be brief.",
  );

/**
 * The verifier fills this in before it reports errors. Going through the terms
 * and facts one by one finds gaps that a general reading misses.
 */
const checklist = z.object({
  terms: z.array(
    z.object({
      term: z.string().min(1),
      card: z
        .int()
        .describe("0-based index of the card that explains it or has the gap."),
      status: z.enum(["defined", "notation", "assumed", "missing"]),
      failingCase: z
        .enum(["given", "missing"])
        .nullable()
        .describe('Required when the status is "defined", otherwise null.'),
      evidence,
    }),
  ),
  claims: z.array(
    z.object({
      claim: z.string().min(1).describe("The claim in a few words."),
      card: z.int().describe("0-based index of the card."),
      status: z.enum(["proved", "labelled", "routine", "unsupported", "false"]),
      evidence,
    }),
  ),
});
type Checklist = z.infer<typeof checklist>;

/** The card and a description of each gap in the checklist. */
export const findGaps = ({
  terms,
  claims,
}: Checklist): { card: number; gap: string }[] => [
  ...terms.flatMap(({ term, card, status, failingCase }) => [
    ...(status === "missing"
      ? [{ card, gap: `"${term}" is not defined` }]
      : []),
    ...(status === "defined" && failingCase === "missing"
      ? [{ card, gap: `"${term}" has no failing case` }]
      : []),
  ]),
  ...claims
    .filter(({ status }) => status === "unsupported" || status === "false")
    .map(({ claim, card, status }) => ({
      card,
      gap: `"${claim}" is ${status}`,
    })),
];

export const verifyLesson = defineTask({
  role: "verifier",
  // Strict, so that passing an answer key fails instead of reaching the model.
  input: z.object({
    concept: conceptContext,
    cards: z.array(z.object({ title: z.string(), body: z.string() })),
    exercises: z.array(exercisePrompt.strict()),
    /** The limit for all cards together, after the corrections. */
    maxWords: z.int(),
  }),
  output: z.object({
    checklist: checklist.describe("Empty lists when there are no cards."),
    cardErrors: z
      .array(
        z.object({
          card: z.int().describe("0-based index of the card."),
          problem: z
            .string()
            .min(1)
            .describe(
              "What was wrong or missing, in one or two sentences that the learner reads.",
            ),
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
        weakness: z
          .string()
          .nullable()
          .describe("Why a valid exercise does not do its job, or null."),
      }),
    ),
  }),
  instructions: `You check a STEM lesson that another author wrote.

Work in this order: the checklist, the corrections, the exercises. The first and the last card are the introduction and the recap. Hold them to the same standard.

Checklist, terms. List every technical term, symbol, named object and informal name in the lesson. Read each card for the words it uses, not only for the words it defines.
- "defined": the lesson defines it, before or where it is first used, by a condition that something can fail to meet. Then failingCase says whether the lesson gives a non-example or a failing case of this definition. A failing case of another definition does not count.
- "notation": the lesson introduces it, and it only names an object or abbreviates a formula. A set or space given by a condition, and a property, are "defined" instead.
- "assumed": the lesson does not explain it, and a learner who is ready for this concept uses it without thinking. A word for what the lesson defines, tests or proves is never "assumed", not even as a second word for a property that the lesson defines under another name.
- "missing": anything else that is not explained, or only after its first use.

Checklist, claims. List every theorem, every general statement in the introduction, the intuition and the recap, and every fact that a proof uses.
- "proved": the lesson proves it, in this card or an earlier one.
- "labelled": the lesson says "stated without proof", with a reason.
- "routine": the learner can check it in one line. A fact that a textbook states as a theorem is not routine, however well known it is. Neither is a property of a standard space or number system that the proof rests on.
- "unsupported": a proof or a label is missing.
- "false": it is not true as written, or true only under a condition that the sentence does not name.

Corrections.
- Correct a card for each gap in the checklist, and for any other mathematical or factual error or missing hypothesis. Do not report style.
- Set the card of a gap to the card that you correct for it. Write one entry per card, which fixes everything in that card.
- A replacement keeps what was right and adds only what is missing, usually a clause or a sentence. It contains no comments about the change.
- All cards together must stay within maxWords, where a formula counts as one word. To make room, shorten an extra example or a repetition, never a definition, a hypothesis or a proof step.

Exercises.
- Solve every exercise yourself, from scratch. You are not given the answer key. Write each solution in full, as a strong student would submit it, with every step that the prompt asks for.
- If an exercise is ambiguous or has no valid answer, say so in "problem".
- When there are cards, judge in "weakness" whether each exercise does its job. A multiple_choice or numeric exercise is a quick check: it is weak when it takes more than a minute, more than two short steps, or a technique that the cards do not use. Any exercise is weak when a card already answers it, or answers the same question with other numbers.

${RIGOR_RULES}

${FORMAT_RULES}`,
  prompt: (input) => asJson(input),
  // The learner never sees the checklist, and its quotes can cut a formula.
  verbatim: ["term", "claim", "evidence"],
  check: ({ checklist, cardErrors, solutions }, input) => {
    const { cards, exercises } = input;
    const kinds = new Map(exercises.map(({ key, kind }) => [key, kind]));
    return [
      ...cardErrors.flatMap(({ card }, i) =>
        card in cards ? [] : [`cardErrors[${i}].card: there is no card ${card}`],
      ),
      // The second replacement would undo the first.
      ...findDuplicates(cardErrors.map(({ card }) => String(card))).map(
        (card) => `cardErrors: card ${card} has more than one entry`,
      ),
      ...checkChecklist(checklist, cardErrors, cards),
      ...checkLength(cardErrors, input),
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

type CardError = { card: number; replacement: string };
type Card = { title: string; body: string };

function checkChecklist(
  checklist: Checklist,
  cardErrors: CardError[],
  cards: Card[],
): string[] {
  const { terms, claims } = checklist;
  if (cards.length > 0 && (terms.length === 0 || claims.length === 0)) {
    return ["checklist: list the terms and the claims of the lesson"];
  }
  return [
    ...terms
      .filter((term) => term.status === "defined" && term.failingCase === null)
      .map(({ term }) => `checklist.terms: "${term}" needs a failingCase`),
    ...findGaps(checklist)
      .filter(({ card }) => !cardErrors.some((error) => error.card === card))
      .map(
        ({ card, gap }) =>
          `checklist: ${gap}, but cardErrors has no entry for card ${card}`,
      ),
  ];
}

function checkLength(
  cardErrors: CardError[],
  { cards, maxWords }: { cards: Card[]; maxWords: number },
): string[] {
  if (cardErrors.length === 0) {
    return [];
  }
  const words = cards.reduce((sum, { title, body }, i) => {
    const error = cardErrors.find(({ card }) => card === i);
    return sum + countWords(`${title} ${error?.replacement ?? body}`);
  }, 0);
  return words > maxWords
    ? [
        `cardErrors: the corrected cards have ${words} words together. The limit is ${maxWords}.`,
      ]
    : [];
}
