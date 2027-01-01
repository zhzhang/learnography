"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import type { ExerciseProgress } from "@/domain/grading";
import { type ActionResult, runAction } from "@/server/action-result";
import {
  getHelp,
  leaveDetour,
  prepareDetour,
  retryVariant,
  writeVariant,
} from "@/server/stuck";

const MAX_DRAFT_LENGTH = 20_000;
const MAX_NOTE_LENGTH = 1_000;

/** Reacts to a second miss, or to "I am stuck" when `asked` is set. */
export async function askForHelp(input: {
  exerciseId: string;
  seen: string | null;
  asked: { draft: string; note: string; hintsUsed: number } | null;
}): Promise<ActionResult<ExerciseProgress>> {
  return runAction(
    "find out what is missing",
    z.object({
      exerciseId: z.uuid(),
      seen: z.uuid().nullable(),
      asked: z
        .object({
          draft: z.string().max(MAX_DRAFT_LENGTH),
          note: z
            .string()
            .trim()
            .max(MAX_NOTE_LENGTH)
            .transform((text) => text || null),
          hintsUsed: z.int().min(0).max(100),
        })
        .nullable(),
    }),
    input,
    async (parsed) => {
      const { progress, opened } = await getHelp(parsed);
      if (opened) {
        after(() => prepareDetour(opened));
        refresh();
      }
      return progress;
    },
  );
}

/** "I already know this". Returns to the exercise that waits. */
export async function leaveSideQuest(
  _previous: string | null,
  formData: FormData,
): Promise<string | null> {
  const result = await runAction(
    "leave the side quest",
    z.uuid(),
    formData.get("detourId"),
    (id) => leaveDetour(id),
  );
  if (!result.ok) {
    return result.error;
  }
  refresh();
  redirect(result.value);
}

/** Writes the new version again. Does nothing while a job is writing it. */
export async function retryNewVersion(
  detourId: string,
): Promise<ActionResult<null>> {
  return runAction(
    "write the new version",
    z.uuid(),
    detourId,
    async (id) => {
      const job = await retryVariant(id);
      if (job) {
        after(() => writeVariant(job));
      }
      refresh();
      return null;
    },
  );
}
