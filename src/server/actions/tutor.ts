"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { type ActionResult, runAction } from "@/server/action-result";
import { askTutor, type TutorTurn } from "@/server/tutor";

const askSchema = z.object({
  sessionId: z.uuid(),
  question: z.string().max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(["learner", "tutor"]),
        text: z.string().max(4000),
      }),
    )
    .max(20),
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