"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { ExerciseProgress } from "@/domain/grading";
import { PRACTICE_COUNT, PRACTICE_LEVELS } from "@/domain/practice";
import { type ActionResult, runAction } from "@/server/action-result";
import {
  addExercises,
  disputeAttempt,
  openHint,
  openSolution,
  submitAttempt,
} from "@/server/exercises";

const MAX_ANSWER_LENGTH = 20_000;
const MAX_NOTE_LENGTH = 1_000;
const MAX_FOCUS_LENGTH = 200;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((text) => text || null);

/** A pass can end a side quest. That also changes the page it returns to. */
function refreshAfterPass(progress: ExerciseProgress): ExerciseProgress {
  if (progress.passed) {
    refresh();
  }
  return progress;
}

/** Grades an answer. This is the first response that can mention the rubric. */
export async function submitAnswer(input: {
  exerciseId: string;
  answer: string;
  hintsUsed: number;
  /** `progress.seen`, so that a double submit counts once. */
  seen: string | null;
  /** The graded attempt being reopened. Null for a first try or a new try. */
  revises?: string | null;
}): Promise<ActionResult<ExerciseProgress>> {
  return runAction(
    "grade the answer",
    z.object({
      exerciseId: z.uuid(),
      answer: z.string().max(MAX_ANSWER_LENGTH),
      hintsUsed: z.int().min(0).max(100),
      seen: z.uuid().nullable(),
      revises: z.uuid().nullable().optional().default(null),
    }),
    input,
    async (parsed) => refreshAfterPass(await submitAttempt(parsed)),
  );
}

export async function disputeGrade(input: {
  attemptId: string;
  objection: string;
}): Promise<ActionResult<ExerciseProgress>> {
  return runAction(
    "settle the dispute",
    z.object({
      attemptId: z.uuid(),
      objection: optionalText(MAX_NOTE_LENGTH),
    }),
    input,
    async (parsed) => refreshAfterPass(await disputeAttempt(parsed)),
  );
}

export async function getHint(input: {
  exerciseId: string;
  index: number;
}): Promise<ActionResult<string>> {
  return runAction(
    "open the hint",
    z.object({ exerciseId: z.uuid(), index: z.int().min(0) }),
    input,
    (parsed) => openHint(parsed),
  );
}

export async function getSolution(
  exerciseId: string,
): Promise<ActionResult<string>> {
  return runAction("open the solution", z.uuid(), exerciseId, (id) =>
    openSolution(id),
  );
}

export type AddExercisesState = { message: string | null; error: string | null };

export async function addMoreExercises(
  _previous: AddExercisesState,
  formData: FormData,
): Promise<AddExercisesState> {
  const result = await runAction(
    "add exercises",
    z.object({
      conceptId: z.uuid(),
      level: z.enum(PRACTICE_LEVELS),
      focus: optionalText(MAX_FOCUS_LENGTH),
    }),
    {
      conceptId: formData.get("conceptId"),
      level: formData.get("level"),
      focus: formData.get("focus") ?? "",
    },
    (parsed) => addExercises(parsed),
  );
  if (!result.ok) {
    return { message: null, error: result.error };
  }
  const count = result.value;
  if (count === 0) {
    return {
      message: null,
      error: "None of the new exercises passed the check. Try again.",
    };
  }
  refresh();
  return {
    message:
      count === PRACTICE_COUNT
        ? `Added ${count} exercises.`
        : `Added ${count} of ${PRACTICE_COUNT} exercises. The others did not pass the check.`,
    error: null,
  };
}
