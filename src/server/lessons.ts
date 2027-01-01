import { type Db, getDb } from "../db/client";
import {
  getDetour,
  getHistory,
  withLearnerLock,
} from "../db/queries/detours";
import { getPrivateExercise } from "../db/queries/exercises";
import { getConcept, listNeighbors } from "../db/queries/graph";
import {
  claimLesson,
  failLesson,
  finishLesson,
  getLearner,
  getLesson,
  insertPlan,
  type Lesson,
  type LessonJob,
  type LessonSession,
  completeSession,
  listCoreLessons,
  listLessonSummaries,
  openSession,
  touchLesson,
  updateStep,
} from "../db/queries/lessons";
import { recordActiveDay, updateMastery } from "../db/queries/motivation";
import { LEARNER_ID } from "../domain/constants";
import { learningDay } from "../domain/day";
import { lastStep, quickCheckCount, type StoredCards } from "../domain/lesson";
import { runTask, TaskStoppedError } from "../llm/run";
import type { TaskInput } from "../llm/tasks";
import type { Exercise } from "../llm/tasks/write-exercises";
import { correctCards } from "./corrected-cards";
import { writeVerifiedExercises } from "./verified-exercises";

/** For tests: replaces the database, the LLM entry point and the clock. */
export type Overrides = {
  db?: Db;
  run?: typeof runTask;
  now?: () => Date;
};

export const clock = () => new Date();

/** The learning day that `now` belongs to. */
export async function readDay(db: Db, now: Date): Promise<string> {
  const { timezone } = await getLearner(db, LEARNER_ID);
  return learningDay(now, timezone);
}

type LessonInput = TaskInput<"writeCards">;

export async function writeLessonCards(
  input: LessonInput,
  run: typeof runTask,
): Promise<StoredCards> {
  const cards = await run("writeCards", input);
  return {
    ...cards,
    nextPreview: input.nextObjective === null ? null : cards.nextPreview,
    corrections: [],
  };
}

/**
 * Corrects the cards, and writes and verifies the exercises, at the same time.
 * Returns null when `onProgress` stopped it. Unlike a quick check, the core
 * exercise cannot be left out.
 */
export async function writeLessonExercises(
  { concept, prerequisites, objective, earlierObjectives }: LessonInput,
  cards: StoredCards,
  run: typeof runTask,
  onProgress?: () => Promise<boolean>,
): Promise<{ cards: StoredCards; exercises: Exercise[] } | null> {
  const [corrected, result] = await Promise.all([
    correctCards(
      { concept, prerequisites, objective, earlierObjectives },
      cards,
      run,
      onProgress,
    ),
    writeVerifiedExercises(
      {
        concept,
        objective,
        cards,
        quickChecks: quickCheckCount(cards.cards.length),
        core: 1,
        practice: 0,
        difficulty: null,
        focus: null,
        variantOf: null,
        avoid: [],
      },
      run,
      onProgress,
    ),
  ]);
  if (!corrected || !result) {
    return null;
  }
  if (!result.exercises.some(({ afterCard }) => afterCard === null)) {
    throw new Error(
      `The core exercise failed verification twice: ${result.dropped.map(({ problem }) => problem).join("; ")}`,
    );
  }
  return { cards: corrected, exercises: result.exercises };
}

/** Plans the lessons of a concept once and returns them. */
export async function planConcept(
  conceptId: string,
  { db = getDb(), run = runTask }: Overrides = {},
): Promise<Lesson[]> {
  const planned = await listCoreLessons(db, conceptId);
  if (planned.length > 0) {
    return planned;
  }
  const [concept, prerequisites, { background }] = await Promise.all([
    getConcept(db, LEARNER_ID, conceptId),
    listNeighbors(db, conceptId, "prerequisites"),
    getLearner(db, LEARNER_ID),
  ]);
  if (!concept) {
    throw new Error(`Concept ${conceptId} does not exist.`);
  }
  const { title, summary, level } = concept;
  const { objectives } = await run("planLessons", {
    concept: { title, summary, level },
    prerequisites: prerequisites.map((prerequisite) => prerequisite.title),
    background,
  });
  await insertPlan(db, conceptId, objectives);
  return listCoreLessons(db, conceptId);
}

/** What a detour lesson must fix: the gap, and how it showed. */
async function readGap(db: Db, lessonId: string): Promise<LessonInput["gap"]> {
  const detour = await getDetour(db, LEARNER_ID, { lessonId });
  const exercise = detour && (await getPrivateExercise(db, detour.exerciseId));
  if (!exercise) {
    throw new Error(`Lesson ${lessonId} has no detour.`);
  }
  // The exercise waits for the detour, so its history ends with the diagnosis.
  const history = await getHistory(db, LEARNER_ID, exercise.id);
  const diagnosis = history.findLast((row) => row.diagnosis)?.diagnosis;
  if (!diagnosis) {
    throw new Error(`The detour ${detour.id} has no diagnosis.`);
  }
  return {
    missing: diagnosis.gap,
    exercise: exercise.prompt,
    answers: history.map(({ answer }) => answer).filter(Boolean),
    note: diagnosis.note,
  };
}

async function readLessonInput(db: Db, lesson: Lesson): Promise<LessonInput> {
  const [concept, prerequisites, plan, { background }] = await Promise.all([
    getConcept(db, LEARNER_ID, lesson.conceptId),
    listNeighbors(db, lesson.conceptId, "prerequisites"),
    listCoreLessons(db, lesson.conceptId),
    getLearner(db, LEARNER_ID),
  ]);
  if (!concept) {
    throw new Error(`Concept ${lesson.conceptId} does not exist.`);
  }
  const { title, summary, level } = concept;
  const index = plan.findIndex(({ id }) => id === lesson.id);
  return {
    concept: { title, summary, level },
    prerequisites: prerequisites.map((prerequisite) => prerequisite.title),
    objective: lesson.objective,
    earlierObjectives: plan
      .slice(0, Math.max(index, 0))
      .map(({ objective }) => objective),
    nextObjective: index < 0 ? null : (plan[index + 1]?.objective ?? null),
    background,
    gap: lesson.kind === "detour" ? await readGap(db, lesson.id) : null,
  };
}

/**
 * Generates a claimed lesson. The cards are saved first, so that the learner can
 * read while the exercises are written and verified. It never throws: a failure
 * makes the lesson "failed", and a retry continues from what was saved.
 */
export async function generateLesson(
  claimed: LessonJob,
  { db = getDb(), run = runTask, now = clock }: Overrides = {},
): Promise<void> {
  let job = claimed;
  let failed = false;
  let saving = Promise.resolve(true);
  // Model calls run at the same time. Each save changes the token that the next
  // one needs, so the saves wait for each other.
  const save = (cards?: StoredCards): Promise<boolean> => {
    saving = saving.then(async () => {
      if (failed) {
        return false;
      }
      const next = await touchLesson(db, job, now(), cards);
      job = next ?? job;
      return next !== null;
    });
    return saving;
  };
  // A rejected output costs a second call, which restarts the clock. When a
  // retry has replaced this job, the second call is not made.
  const runTimed: typeof runTask = (task, input, options) =>
    run(task, input, { ...options, beforeRetry: () => save() });
  try {
    const input = await readLessonInput(db, job.lesson);
    let { cards } = job.lesson;
    if (cards?.pendingRewrite) {
      const rewritten = await runTimed("rewriteLesson", {
        concept: input.concept,
        prerequisites: input.prerequisites,
        objective: input.objective,
        earlierObjectives: input.earlierObjectives,
        nextObjective: input.nextObjective,
        background: input.background,
        material: cards.rewriteMaterial ?? [],
        elsewhere: cards.elsewhere ?? [],
      });
      cards = {
        ...rewritten,
        nextPreview: input.nextObjective === null ? null : rewritten.nextPreview,
        corrections: [],
      };
      if (!(await save(cards))) {
        return;
      }
    } else if (!cards) {
      cards = await writeLessonCards(input, runTimed);
      if (!(await save(cards))) {
        return;
      }
    }
    const result = await writeLessonExercises(input, cards, runTimed, () =>
      save(),
    );
    if (result) {
      await finishLesson(db, job, result.cards, result.exercises);
    }
  } catch (error) {
    if (error instanceof TaskStoppedError) {
      return;
    }
    console.error(`Could not generate lesson ${job.lesson.id}:`, error);
    // A call that still runs must not make the lesson "cards_ready" again.
    failed = true;
    await saving.catch(() => {});
    await failLesson(db, job);
  }
}

/** Generates the lesson after this one, unless that was already tried. */
export async function prefetchNextLesson(
  lesson: Pick<Lesson, "conceptId" | "position">,
  overrides: Overrides = {},
): Promise<void> {
  const { db = getDb(), now = clock } = overrides;
  if (lesson.position === null) {
    return;
  }
  const plan = await listCoreLessons(db, lesson.conceptId);
  const next = plan.find(({ position }) => position === lesson.position! + 1);
  const job =
    next && (await claimLesson(db, next.id, now(), { prefetch: true }));
  if (job) {
    await generateLesson(job, overrides);
  }
}

/**
 * Opens the first lesson of a concept that is not completed. The caller must run
 * `generateLesson` for the returned job, in the background.
 */
export async function startNextLesson(
  conceptId: string,
  overrides: Overrides = {},
): Promise<{ sessionId: string; job: LessonJob | null } | null> {
  const { db = getDb(), now = clock } = overrides;
  await planConcept(conceptId, overrides);
  const next = (await listLessonSummaries(db, LEARNER_ID, conceptId)).find(
    ({ completed }) => !completed,
  );
  const lesson = next && (await getLesson(db, next.id));
  if (!lesson) {
    return null;
  }
  // Before the session, so that a session never belongs to an unclaimed lesson.
  const job = await claimLesson(db, lesson.id, now());
  const openedAt = now();
  const sessionId = await openSession(db, {
    learnerId: LEARNER_ID,
    lesson,
    now: openedAt,
    localDate: await readDay(db, openedAt),
  });
  return { sessionId, job };
}

export async function saveStep(
  session: LessonSession,
  step: number,
  { db = getDb(), now = clock }: Overrides = {},
): Promise<void> {
  const { cards } = session.lesson;
  if (!cards || step < 0 || step > lastStep(cards.cards.length)) {
    throw new Error(`Step ${step} does not exist in this lesson.`);
  }
  await updateStep(db, session.id, step, now());
}

/**
 * Completes the session and gives credit for it, both once. Only a ready lesson
 * with an attempt at its core can be completed. A detour lesson completes when its core exercise is passed, never here.
 */
export async function finishSession(
  session: LessonSession,
  coreAttempted: boolean,
  { db = getDb(), now = clock }: Overrides = {},
): Promise<boolean> {
  const { status, kind } = session.lesson;
  if (status !== "ready" || kind === "detour" || !coreAttempted) {
    return false;
  }
  const completedAt = now();
  const today = await readDay(db, completedAt);
  const { conceptId } = session.lesson;
  await withLearnerLock(db, LEARNER_ID, async (tx) => {
    if (await completeSession(tx, session.id, completedAt, today)) {
      await recordActiveDay(tx, LEARNER_ID, today);
      await updateMastery(tx, LEARNER_ID, conceptId, completedAt);
    }
  });
  return true;
}
