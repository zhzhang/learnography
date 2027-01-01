import { z } from "zod";
import { EXERCISE_KINDS, type Level, LEVELS } from "../../domain/constants";
import type { Role } from "../registry";

export type TaskDefinition<Input, Output> = {
  role: Role;
  input: z.ZodType<Input>;
  output: z.ZodType<Output>;
  instructions: string;
  prompt: (input: Input) => string;
  /** Repairs the output in code, before it is checked. */
  tidy?: (output: Output, input: Input) => Output;
  /** Rules that the schema cannot express. Returns one message per problem. */
  check?: (output: Output, input: Input) => string[];
  /** Output fields that copy the learner's Typst, so they are not Markdown. */
  verbatim?: string[];
};

/** Infers the input and output types of a task from its schemas. */
export function defineTask<Input, Output>(
  definition: TaskDefinition<Input, Output>,
): TaskDefinition<Input, Output> {
  return definition;
}

// Output schemas use nullable fields instead of unions and optional fields,
// because providers support those differently in structured output.

export const conceptProposal = z.object({
  title: z
    .string()
    .min(1)
    .describe("The standard name, in the singular, as plain text without LaTeX."),
  aliases: z
    .array(z.string())
    .describe(
      "Other names of the same concept, as plain text, never of a part, a special case or a related result. May be empty.",
    ),
  summary: z
    .string()
    .min(1)
    .describe("One or two precise sentences on this concept only."),
  level: z.enum(LEVELS).describe("Where the concept is usually first taught."),
  domain: z.string().min(1).describe('For example "functional analysis".'),
});
export type ConceptProposal = z.infer<typeof conceptProposal>;

/** A concept as a prompt needs it. */
export const conceptContext = z.object({
  title: z.string(),
  summary: z.string(),
  level: z.enum(LEVELS),
});

export const existingConcept = z.object({
  id: z.string(),
  title: z.string(),
  aliases: z.array(z.string()),
});
export type ExistingConcept = z.infer<typeof existingConcept>;

/** Points to a concept in the graph, or proposes a new one. */
export const conceptReference = {
  existingConceptId: z
    .string()
    .nullable()
    .describe("The id of a listed concept, or null when it is not listed."),
  newConcept: conceptProposal
    .nullable()
    .describe("The concept when it is not listed, otherwise null."),
};

export function checkConceptReference(
  reference: {
    existingConceptId: string | null;
    newConcept: ConceptProposal | null;
  },
  existing: ExistingConcept[],
  path: string,
): string[] {
  const { existingConceptId, newConcept } = reference;
  if ((existingConceptId === null) === (newConcept === null)) {
    return [`${path}: set exactly one of existingConceptId and newConcept`];
  }
  if (
    existingConceptId !== null &&
    !existing.some((concept) => concept.id === existingConceptId)
  ) {
    return [`${path}: existingConceptId is not in the list of concepts`];
  }
  return [];
}

export const answerKey = z.object({
  solution: z.string().min(1).describe("A complete worked solution."),
  correctOption: z
    .int()
    .nullable()
    .describe("0-based index. Only for multiple_choice, otherwise null."),
  numericValue: z
    .number()
    .nullable()
    .describe("Only for numeric, otherwise null."),
  tolerance: z
    .number()
    .nullable()
    .describe("Largest accepted absolute error. Only for numeric."),
});
export type AnswerKey = z.infer<typeof answerKey>;

export const rubricItem = z.object({
  id: z.string().min(1).describe('Short and unique, for example "r1".'),
  criterion: z.string().min(1).describe("One thing that is met or not met."),
  points: z.int().min(1).max(10),
});
export type RubricItem = z.infer<typeof rubricItem>;

/** The part of an exercise that the learner may see. */
export const exercisePrompt = z.object({
  key: z.string().min(1).describe('Unique in this lesson, for example "core".'),
  kind: z.enum(EXERCISE_KINDS),
  prompt: z.string().min(1),
  options: z
    .array(z.string())
    .nullable()
    .describe("2 to 6 options for multiple_choice, otherwise null."),
});
export type ExercisePrompt = z.infer<typeof exercisePrompt>;

export const FORMAT_RULES = `Format:
- Write Markdown. Put inline math in $...$ and display math in $$...$$, as LaTeX that KaTeX can render. Do not use \\( \\) or \\[ \\].
- Write absolute values and norms as \\lvert x \\rvert and \\lVert x \\rVert, because a minus sign after a plain | gets the wrong spacing.
- Keep each inline formula on one line. Write a literal dollar sign as \\$.
- Put Typst code or a quotation of the learner's raw answer in backticks.`;

/** What one concept of the graph is. Prompts that name or scope one share it. */
export const SCOPE_RULES = `Scope:
- A concept is one atomic topic with a standard name, about the scope of one Wikipedia page.
- A named identity, theorem, lemma, inequality, transform, algorithm or construction is a concept of its own, also when a textbook gives it as a section of a larger subject. Parseval's identity, the convolution theorem and the fast Fourier transform are each separate from the discrete Fourier transform.
- The definition of a topic, its notation, its examples and failing cases, and the basic properties that follow at once, such as linearity, belong to the topic. They are not concepts of their own. The inverse of a transform belongs to the transform.
- One concept covers the usual forms of its idea. A special case or another setting is separate only when it has a standard name of its own, as the discrete Fourier transform does beside the Fourier transform.
- A field, a course, a textbook chapter or a list of topics is not one concept.`;

export const RIGOR_RULES = `Rigor:
- State every definition with all its hypotheses, and define every symbol before you use it.
- Define every technical term that the reader may not know, before you use it. This includes a word from a prerequisite that a definition, theorem or proof here depends on, a second word for the same property, and an informal name for an object. Half a sentence is enough. Do not explain words and facts that a reader at this level uses every day.
- Give a non-example or a failing case for each definition. This includes the definition of a type of convergence, and of a set or space that is given by a condition. One clause is enough.
- Prove each theorem, or label it "stated without proof" and give the reason. Do the same for each fact that a proof relies on. That a fact is well known is no reason to leave out the label. Only a step that the learner can check in one line needs neither.
- Every sentence must be true as it is written, also in the introduction, the intuition and the recap. When something holds only under a condition, name the condition.
- Label intuition as intuition.`;

const SCHOOL = `The reader knows arithmetic with negative numbers, fractions and decimals, the order of the numbers, the number line, variables, equations, and the everyday words for them. Properties of numbers and shapes that pupils use without proof need no label. What lies beneath them, such as the construction of the real numbers or axioms, is outside the lesson: never mention it or ask for it.`;
const UNIVERSITY = `A proof or an example that rests on a theorem, or on the convergence of a particular series or integral, must name it and say that it is stated without proof. That holds even when the reader has probably seen it, because the reader must be able to tell what the lesson proves. Rules for computing and facts that need one line need no label.`;

/** What a reader is assumed to know. The author and the verifier share it. */
export const LEVEL_GUIDE: Record<Level, string> = {
  middle: `Middle school. ${SCHOOL}`,
  high: `High school. ${SCHOOL} The reader also knows functions, graphs, powers, roots and basic geometry.`,
  undergrad: `Undergraduate. The reader knows school mathematics, sets, functions and the usual first courses in calculus and linear algebra, unless the concept belongs to them. ${UNIVERSITY}`,
  grad: `Graduate. The reader knows an undergraduate degree: linear algebra, real analysis, the usual sets and number systems, and their vocabulary. ${UNIVERSITY}`,
  postgrad: `Postgraduate. The reader knows the core graduate courses of the field and their vocabulary. ${UNIVERSITY}`,
};

/** The limit for the exposition of a lesson, also after corrections. */
export const MAX_LESSON_WORDS = 700;
/** What an author is told, so that corrections have room. */
export const DRAFT_WORDS = 600;
/** A draft above this is rejected. Models miscount, so it is a bit higher. */
export const MAX_DRAFT_WORDS = 650;

/** Counts each formula as one word. */
export function countWords(text: string): number {
  return text
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g, " formula ")
    .split(/\s+/)
    .filter(Boolean).length;
}

export function asJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function findDuplicates(values: string[]): string[] {
  return [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];
}

/** Checks that the output covers each expected id exactly once. */
export function checkCoverage(
  actual: string[],
  expected: string[],
  path: string,
): string[] {
  return [
    ...findDuplicates(actual).map((id) => `${path}: "${id}" appears twice`),
    ...expected
      .filter((id) => !actual.includes(id))
      .map((id) => `${path}: "${id}" is missing`),
    ...actual
      .filter((id) => !expected.includes(id))
      .map((id) => `${path}: "${id}" is not in the input`),
  ];
}
