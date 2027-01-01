import { z } from "zod";
import {
  asJson,
  checkConceptReference,
  conceptContext,
  conceptReference,
  defineTask,
  existingConcept,
  FORMAT_RULES,
  SCOPE_RULES,
} from "./shared";

export const expandGraph = defineTask({
  role: "teacher",
  input: z.object({
    concept: conceptContext,
    existing: z.array(existingConcept),
    maxPrerequisites: z.int().min(1),
  }),
  output: z.object({
    prerequisites: z.array(
      z.object({
        ...conceptReference,
        reason: z
          .string()
          .min(1)
          .describe("What in the concept cannot be understood without it."),
      }),
    ),
  }),
  instructions: `You find the direct prerequisites of a STEM concept for a knowledge graph.

- A direct prerequisite is needed to state the concept or to follow its central argument. Leave out prerequisites of prerequisites.
- Never return the concept itself or a concept that builds on it. A named result about the concept, such as Parseval's identity for the discrete Fourier transform, builds on it.
- Return each needed topic on its own. When the concept needs a named result, return that result, not the larger subject that contains it.
- When a listed concept is the same idea, even under another name, use its id. A listed concept that has the idea only as one part is not the same idea. Propose a new concept only when none matches.

${SCOPE_RULES}

${FORMAT_RULES}`,
  prompt: ({ concept, existing, maxPrerequisites }) =>
    `Concept:\n${asJson(concept)}\n\nConcepts already in the graph:\n${asJson(existing)}\n\nReturn at most ${maxPrerequisites} direct prerequisites, most important first.`,
  check: ({ prerequisites }, { existing, maxPrerequisites }) => [
    ...(prerequisites.length > maxPrerequisites
      ? [`prerequisites: at most ${maxPrerequisites} are allowed`]
      : []),
    ...prerequisites.flatMap((prerequisite, i) =>
      checkConceptReference(prerequisite, existing, `prerequisites[${i}]`),
    ),
  ],
});
