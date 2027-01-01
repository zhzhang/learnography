import { z } from "zod";
import { EXERCISE_KINDS, LEVELS } from "../../domain/constants";
import type { Role } from "../registry";

export type TaskDefinition<Input, Output> = {
  role: Role;
  input: z.ZodType<Input>;
  output: z.ZodType<Output>;
  instructions: string;
  prompt: (input: Input) => string;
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
    .describe("Other names of the same concept, as plain text. May be empty."),
  summary: z.string().min(1).describe("One or two precise sentences."),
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

export const RIGOR_RULES = `Rigor:
- State every definition with all its hypotheses, and define every symbol before you use it.
- Prove each theorem, or label it "stated without proof" and give the reason.
- Label intuition as intuition.
- Give a non-example or a failing case for each definition.`;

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
