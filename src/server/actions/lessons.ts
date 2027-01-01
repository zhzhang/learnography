"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import {
  claimLesson,
  getLessonSession,
  type LessonSession,
} from "@/db/queries/lessons";
import { LEARNER_ID } from "@/domain/constants";
import { type ActionResult, runAction } from "@/server/action-result";
import { InputError } from "@/server/exercises";
import { loadLessonView } from "@/server/lesson-view";
import {
  finishSession,
  generateLesson,
  prefetchNextLesson,
  saveStep,
  startNextLesson,
} from "@/server/lessons";

/** The next lesson is prefetched once the learner is past the first card. */
const PREFETCH_FROM_STEP = 2;

async function requireSession(id: string): Promise<LessonSession> {
  const session = await getLessonSession(getDb(), LEARNER_ID, id);
  if (!session) {
    throw new InputError("This lesson session no longer exists.");
  }
  return session;
}

/** Plans the concept if needed and opens its next lesson. */
export async function startLesson(
  _previous: string | null,
  formData: FormData,
): Promise<string | null> {
  const result = await runAction(
    "start the lesson",
    z.uuid(),
    formData.get("conceptId"),
    async (conceptId) => {
      const started = await startNextLesson(conceptId);
      if (!started) {
        throw new InputError("You have completed every lesson here.");
      }
      const { job, sessionId } = started;
      if (job) {
        after(() => generateLesson(job));
      }
      return sessionId;
    },
  );
  if (!result.ok) {
    return result.error;
  }
  redirect(`/learn/${result.value}`);
}

/** Restarts a failed generation. Does nothing while one is running. */
export async function retryLesson(
  lessonId: string,
): Promise<ActionResult<null>> {
  return runAction("retry the lesson", z.uuid(), lessonId, async (id) => {
    const job = await claimLesson(getDb(), id, new Date());
    if (job) {
      after(() => generateLesson(job));
    }
    return null;
  });
}

export async function saveProgress(input: {
  sessionId: string;
  step: number;
}): Promise<ActionResult<null>> {
  return runAction(
    "save the progress",
    z.object({ sessionId: z.uuid(), step: z.int() }),
    input,
    async ({ sessionId, step }) => {
      const session = await requireSession(sessionId);
      await saveStep(session, step);
      if (step >= PREFETCH_FROM_STEP && session.completedAt === null) {
        after(() => prefetchNextLesson(session.lesson));
      }
      return null;
    },
  );
}

export async function completeLesson(
  sessionId: string,
): Promise<ActionResult<null>> {
  return runAction("complete the lesson", z.uuid(), sessionId, async (id) => {
    const session = await requireSession(id);
    if (session.lesson.kind === "detour") {
      throw new InputError("Pass the exercise to finish this side quest.");
    }
    const view = await loadLessonView(id);
    const core = view?.exercises.find(({ afterCard }) => afterCard === null);
    const attempted = core ? (view?.progress[core.id]?.attempts ?? 0) > 0 : false;
    if (!(await finishSession(session, attempted))) {
      throw new InputError("Answer the core exercise before you finish.");
    }
    refresh();
    return null;
  });
}
