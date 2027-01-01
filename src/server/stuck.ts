import { getDb } from "../db/client";
import {
  claimVariant,
  type DetourOrigin,
  finishVariant,
  getDetour,
  getHistory,
  type HistoryRow,
  insertDetour,
  listActiveDetours,
  listEndedDetours,
  listOrigins,
  type OpenedDetour,
  saveDiagnosis,
  skipDetour,
  toEvents,
  touchVariant,
  type VariantJob,
  withLearnerLock,
} from "../db/queries/detours";
import { getPrivateExercise, listPrompts } from "../db/queries/exercises";
import {
  type Concept,
  getConcept,
  insertDetourTarget,
  listNeighbors,
  splitByDirection,
} from "../db/queries/graph";
import { getLesson } from "../db/queries/lessons";
import { LEARNER_ID } from "../domain/constants";
import { type ExerciseProgress, isBlankAnswer } from "../domain/grading";
import { SEED_LIMITS } from "../domain/graph";
import {
  currentTries,
  decideNext,
  mustDetour,
  needsDiagnosis,
  type StoredDiagnosis,
  type StuckEvent,
} from "../domain/stuck";
import { runTask, TaskStoppedError } from "../llm/run";
import {
  InputError,
  practiceObjective,
  readProgress,
  requireExercise,
} from "./exercises";
import { clock, generateLesson, type Overrides, readDay } from "./lessons";
import { expandConcept } from "./seed";
import { writeCheckedVariant } from "./variant";

type HelpRequest = {
  exerciseId: string;
  /** The newest row that the learner saw, from `ExerciseProgress.seen`. */
  seen: string | null;
  /** Set for "I am stuck". Null after a miss, when the app acts by itself. */
  asked: { draft: string; note: string | null; hintsUsed: number } | null;
};

const ASKED: StuckEvent = { kind: "asked", cause: null, explained: false };

const isSerious = ({ feedback }: HistoryRow) => !feedback?.blank;

const toConcept = ({ id, title, aliases }: Concept) => ({ id, title, aliases });

/**
 * Finds out why the learner is stuck and reacts: a hint at a slip, a
 * re-explanation, or a detour. The caller must run `prepareDetour` for an opened
 * detour, in the background.
 *
 * A request from a double click or an old tab changes nothing.
 */
export async function getHelp(
  { exerciseId, seen, asked }: HelpRequest,
  { db = getDb(), run = runTask, now = clock }: Overrides = {},
): Promise<{ progress: ExerciseProgress; opened: OpenedDetour | null }> {
  const exercise = await requireExercise(db, exerciseId);
  if (exercise.afterCard !== null) {
    throw new InputError("A quick check has hints and a solution instead.");
  }
  const unchanged = async () => ({
    progress: await readProgress(db, exerciseId, now()),
    opened: null,
  });

  const all = currentTries(await getHistory(db, LEARNER_ID, exerciseId));
  const history = all.filter(isSerious);
  const events = [...toEvents(history), ...(asked ? [ASKED] : [])];
  /** Another request was faster. Read again under the lock. */
  const isStale = async (tx: Parameters<typeof getHistory>[0]) => {
    const [rows, active] = await Promise.all([
      getHistory(tx, LEARNER_ID, exerciseId),
      listActiveDetours(tx, LEARNER_ID),
    ]);
    return (
      (rows.at(-1)?.id ?? null) !== seen ||
      !needsDiagnosis([
        ...toEvents(currentTries(rows).filter(isSerious)),
        ...(asked ? [ASKED] : []),
      ]) ||
      active.some((detour) => detour.exerciseId === exerciseId)
    );
  };
  if (await isStale(db)) {
    return unchanged();
  }

  if (!exercise.conceptId) {
    throw new InputError("This exercise no longer belongs to a concept.");
  }
  const conceptId = exercise.conceptId;
  const concept = await getConcept(db, LEARNER_ID, conceptId);
  if (!concept) {
    throw new InputError("This concept no longer exists.");
  }
  const { title, summary, level, foundational } = concept;
  const context = { title, summary, level };
  const { kind, prompt, options, answerKey } = exercise;
  const shown = { key: exercise.id, kind, prompt, options };
  const draft = asked && !isBlankAnswer(asked.draft) ? asked.draft : null;
  const note = asked?.note ?? null;
  const [{ existing, downstream }, ended] = await Promise.all([
    splitByDirection(db, concept.id),
    listEndedDetours(db, LEARNER_ID, concept.id),
  ]);

  const diagnosis = await run("diagnoseGap", {
    concept: context,
    exercise: shown,
    solution: answerKey.solution,
    attempts: [
      ...history
        .filter(({ answer }) => answer)
        .map(({ answer, feedback }) => ({
          answer,
          feedback: feedback?.feedback ?? "Not graded. The learner asked for help.",
        })),
      ...(draft
        ? [{ answer: draft, feedback: "Not graded. The learner asks for help now." }]
        : []),
    ],
    note,
    existing: existing.map(toConcept),
    downstream: downstream.map(toConcept),
    detours: ended.map(({ concept, status }) => ({
      concept,
      outcome: status === "passed" ? "passed" : "already_known",
    })),
    upstreamOnly: mustDetour(events, foundational),
  });
  const action = decideNext(
    [...events.slice(0, -1), { ...events[events.length - 1], cause: diagnosis.cause }],
    foundational,
  );

  const save = (
    tx: Parameters<typeof saveDiagnosis>[0],
    explanation: StoredDiagnosis["explanation"],
  ) =>
    saveDiagnosis(tx, {
      learnerId: LEARNER_ID,
      exerciseId,
      target: asked
        ? {
            draft: asked.draft,
            hintsUsed: Math.min(asked.hintsUsed, exercise.hints.length),
          }
        : { attemptId: history[history.length - 1].id },
      diagnosis: { ...diagnosis, note, explanation },
    });

  if (action === "detour") {
    const startedAt = now();
    const localDate = await readDay(db, startedAt);
    const result = await withLearnerLock(db, LEARNER_ID, async (tx) => {
      if (await isStale(tx)) {
        return "stale";
      }
      const target = await insertDetourTarget(tx, concept.id, {
        existingConceptId: diagnosis.existingConceptId,
        newConcept: diagnosis.newConcept,
        reason: diagnosis.gap,
      });
      if (!target) {
        return "not_upstream";
      }
      await save(tx, null);
      const active = await listActiveDetours(tx, LEARNER_ID);
      const parent =
        exercise.lessonId &&
        active.find(({ lessonId }) => lessonId === exercise.lessonId);
      return insertDetour(tx, {
        learnerId: LEARNER_ID,
        exercise: { id: exercise.id, conceptId },
        parentDetourId: parent ? parent.id : null,
        target,
        objective: diagnosis.gap,
        now: startedAt,
        localDate,
      });
    });
    if (result !== "not_upstream") {
      return {
        ...(await unchanged()),
        opened: result === "stale" ? null : result,
      };
    }
  }

  // Also when the graph changed meanwhile and no longer allows the detour.
  const explanation =
    action === "retry"
      ? null
      : await run("reteach", {
          concept: context,
          gap: diagnosis.gap,
          exercise: shown,
          answers: [...history.map(({ answer }) => answer), draft ?? ""].filter(
            Boolean,
          ),
          note,
          earlier: history.flatMap(({ diagnosis }) =>
            diagnosis?.explanation ? [diagnosis.explanation] : [],
          ),
        });
  await withLearnerLock(db, LEARNER_ID, async (tx) => {
    if (!(await isStale(tx))) {
      await save(tx, explanation);
    }
  });
  return unchanged();
}

/**
 * Writes the lesson of a new detour, the variant to return to, and the next level
 * of the graph. It never throws. The lesson and the variant can be retried.
 */
export async function prepareDetour(
  { target, lesson, variant }: OpenedDetour,
  overrides: Overrides = {},
): Promise<void> {
  await Promise.all([
    generateLesson(lesson, overrides),
    writeVariant(variant, overrides),
    expandConcept(target, SEED_LIMITS.indirect, overrides).catch((error) => {
      // The lesson does not need it, and a later detour can add concepts itself.
      console.error(`Could not expand "${target.title}":`, error);
    }),
  ]);
}

/** Writes the variant of the exercise that opened a detour. It never throws. */
export async function writeVariant(
  claimed: VariantJob,
  { db = getDb(), run = runTask, now = clock }: Overrides = {},
): Promise<void> {
  let job = claimed;
  const restartClock = async () => {
    const next = await touchVariant(db, job, now());
    job = next ?? job;
    return next !== null;
  };
  const runTimed: typeof runTask = (task, input, options) =>
    run(task, input, { ...options, beforeRetry: restartClock });
  try {
    const detour = await getDetour(db, LEARNER_ID, { id: job.detourId });
    const original =
      detour && (await getPrivateExercise(db, detour.exerciseId));
    const concept =
      original?.conceptId &&
      (await getConcept(db, LEARNER_ID, original.conceptId));
    if (!concept) {
      throw new Error("The failed exercise no longer exists.");
    }
    const { title, summary, level } = concept;
    const { difficulty, lessonId } = original;
    const lesson = lessonId ? await getLesson(db, lessonId) : null;
    const cards = lesson?.cards ?? null;
    const prerequisites = (
      await listNeighbors(db, concept.id, "prerequisites")
    ).map(({ title: name, summary: text, level: at }) => ({
      title: name,
      summary: text,
      level: at,
    }));
    const variant = await writeCheckedVariant(
      {
        concept: { title, summary, level },
        objective: lesson ? lesson.objective : practiceObjective(title),
        difficulty,
        original,
        lesson:
          lesson && cards
            ? { objective: lesson.objective, cards }
            : null,
        prerequisites,
        avoid: await listPrompts(db, concept.id),
      },
      runTimed,
      restartClock,
    );
    if (!variant) {
      // Stopped, or neither version matched. finishVariant ignores a replaced job.
      await finishVariant(db, job, null);
      return;
    }
    await finishVariant(db, job, { original, variant });
  } catch (error) {
    if (error instanceof TaskStoppedError) {
      return;
    }
    console.error(`Could not write the variant for ${job.detourId}:`, error);
    await finishVariant(db, job, null);
  }
}

/** Takes a failed variant again. Null when it exists or is being written. */
export const retryVariant = (
  detourId: string,
  { db = getDb(), now = clock }: Overrides = {},
): Promise<VariantJob | null> =>
  claimVariant(db, LEARNER_ID, detourId, now());

export const originHref = ({ sessionId, conceptId }: DetourOrigin): string =>
  sessionId ? `/learn/${sessionId}` : `/concepts/${conceptId}`;

/** "I already know this". Returns the page with the exercise that waits. */
export async function leaveDetour(
  detourId: string,
  { db = getDb(), now = clock }: Overrides = {},
): Promise<string> {
  const detour = await getDetour(db, LEARNER_ID, { id: detourId });
  if (!detour) {
    throw new InputError("This side quest no longer exists.");
  }
  const endedAt = now();
  const localDate = await readDay(db, endedAt);
  await withLearnerLock(db, LEARNER_ID, (tx) =>
    skipDetour(tx, detourId, { learnerId: LEARNER_ID, now: endedAt, localDate }),
  );
  return originHref((await listOrigins(db, LEARNER_ID, detour)).at(-1)!);
}
