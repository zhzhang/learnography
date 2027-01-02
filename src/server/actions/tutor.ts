"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { type ActionResult, runAction } from "@/server/action-result";
import { generateLesson } from "@/server/lessons";
import {
  applyConceptRefactor,
  claimPendingRewrites,
  planRewrittenConcept,
  prepareRewrittenLessons,
  proposeConceptRefactor,
  type ProposedRefactor,
} from "@/server/refactor";
import { askTutor, type TutorTurn } from "@/server/tutor";

const historySchema = z
  .array(
    z.object({
      role: z.enum(["learner", "tutor"]),
      text: z.string().max(4000),
    }),
  )
  .max(20);

const askSchema = z.object({
  sessionId: z.uuid(),
  question: z.string().max(2000),
  history: historySchema,
});

const proposeSchema = z.object({
  request: z.string().max(2000),
  history: historySchema,
});

const changeSchema = z.object({
  kind: z.enum(["split", "extract", "merge", "revise"]),
  sourceIds: z.array(z.string()).min(1),
  targets: z
    .array(
      z.object({
        existingConceptId: z.string().nullable(),
        title: z.string().min(1),
        covers: z.string().min(1),
      }),
    )
    .min(1),
  exercises: z.array(
    z.object({
      exerciseId: z.string(),
      existingConceptId: z.string().nullable(),
      newTitle: z.string().nullable(),
      reason: z.string().min(1),
    }),
  ),
  reason: z.string().min(1),
});

const applySchema = z.object({
  request: z.string().max(2000),
  fingerprint: z.string().min(1),
  change: changeSchema,
});

/** Asks the lesson tutor. A saved card change refreshes the lesson view. */
export async function askLessonTutor(input: {
  sessionId: string;
  question: string;
  history: { role: "learner" | "tutor"; text: string }[];
}): Promise<ActionResult<TutorTurn>> {
  return runAction("ask the tutor", askSchema, input, async (parsed) => {
    const turn = await askTutor(parsed);
    if (turn.changes.length > 0) {
      refresh();
    }
    return turn;
  });
}

/** Proposes a concept rewrite. Nothing is saved until the learner confirms. */
export async function proposeTutorRefactor(input: {
  request: string;
  history: { role: "learner" | "tutor"; text: string }[];
}): Promise<ActionResult<ProposedRefactor>> {
  return runAction(
    "propose a concept rewrite",
    proposeSchema,
    input,
    (parsed) => proposeConceptRefactor(parsed),
  );
}

/** Applies one approved change, then rewrites the affected lessons. */
export async function applyTutorRefactor(input: {
  request: string;
  fingerprint: string;
  change: z.infer<typeof changeSchema>;
}): Promise<ActionResult<{ lessonIds: string[] }>> {
  return runAction("apply a concept rewrite", applySchema, input, async (parsed) => {
    const applied = await applyConceptRefactor(parsed);
    let lessonIds = applied.lessonIds;
    try {
      for (const conceptId of applied.conceptIds) {
        await planRewrittenConcept(conceptId);
      }
      lessonIds = await prepareRewrittenLessons(
        applied.conceptIds,
        applied.lessonIds,
        parsed.change.targets.map(({ title }) => title),
      );
      const jobs = await claimPendingRewrites();
      for (const job of jobs) {
        after(() => generateLesson(job));
      }
    } catch (error) {
      // The graph change is already saved. Opening the concept starts the rewrite.
      console.error("Could not start the lesson rewrite:", error);
    }
    refresh();
    return { lessonIds };
  });
}
