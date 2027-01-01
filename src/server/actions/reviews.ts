"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { REVIEW_GRADES, type ReviewGrade } from "@/domain/review";
import { type ActionResult, runAction } from "@/server/action-result";
import { rateReview, startReview } from "@/server/reviews";

/** Opens the review session. It only returns when that fails. */
export async function beginReview(): Promise<string | null> {
  const result = await runAction("start the review", z.null(), null, () =>
    startReview(),
  );
  if (!result.ok) {
    return result.error;
  }
  redirect(`/review/${result.value}`);
}

/** Returns whether the session is complete. */
export async function rateRecall(input: {
  sessionId: string;
  conceptId: string;
  reps: number;
  grade: ReviewGrade;
}): Promise<ActionResult<boolean>> {
  return runAction(
    "save the review",
    z.object({
      sessionId: z.uuid(),
      conceptId: z.uuid(),
      reps: z.int().min(0),
      grade: z.enum(REVIEW_GRADES),
    }),
    input,
    async (parsed) => {
      const completed = await rateReview(parsed);
      refresh();
      return completed;
    },
  );
}
