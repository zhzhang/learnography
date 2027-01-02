import { and, eq, inArray, isNotNull, max } from "drizzle-orm";
import { type Db, getDb, type Transaction } from "../db/client";
import { withLearnerLock } from "../db/queries/detours";
import {
  listConcepts,
  listEdges,
  lockGraph,
  removeRefactorSources,
  writeRefactorEdges,
  writeRefactorGraph,
} from "../db/queries/graph";
import {
  claimLesson,
  getLearner,
  insertPlan,
  listCoreLessons,
  listLessons,
  refreshLessonStatus,
  type LessonJob,
} from "../db/queries/lessons";
import { getMastery, updateMastery } from "../db/queries/motivation";
import {
  attempts,
  exercises,
  learnerConcepts,
  lessons,
} from "../db/schema";
import { LEARNER_ID } from "../domain/constants";
import { toSections, type StoredCards } from "../domain/lesson";
import {
  describeChange,
  describePlacements,
  type ExercisePlacement,
  type FinishedExercise,
  graphFingerprint,
  placeFinishedExercise,
  planRewrite,
  RefactorError,
  type ScopeConcept,
  type ScopeOther,
} from "../domain/refactor";
import { MissingFixtureError } from "../llm/fixtures";
import { runTask } from "../llm/run";
import type { RefactorChange } from "../llm/tasks/propose-refactor";
import { InputError } from "./exercises";
import { generateLesson, planConcept, type Overrides } from "./lessons";

export type ProposedRefactor = {
  reply: string;
  changes: RefactorChange[];
  fingerprint: string | null;
  preview: string[];
};

async function readScope(db: Db | Transaction): Promise<{
  concepts: ScopeConcept[];
  others: ScopeOther[];
  fingerprint: string;
  finished: FinishedExercise[];
}> {
  const [conceptRows, edgeRows, lessonRows] = await Promise.all([
    listConcepts(db),
    listEdges(db),
    listLessons(db),
  ]);
  const concepts: ScopeConcept[] = conceptRows.map((concept) => ({
    id: concept.id,
    title: concept.title,
    summary: concept.summary,
    level: concept.level,
    aliases: concept.aliases,
    domain: concept.domain,
    prerequisites: edgeRows
      .filter((edge) => edge.conceptId === concept.id)
      .map((edge) => edge.prerequisiteId),
    dependents: edgeRows
      .filter((edge) => edge.prerequisiteId === concept.id)
      .map((edge) => edge.conceptId),
    lessons: lessonRows
      .filter((lesson) => lesson.conceptId === concept.id)
      .map((lesson) => ({
        objective: lesson.objective,
        sections: lesson.cards ? toSections(lesson.cards) : [],
      })),
    finishedExercises: [],
  }));
  const finishedRows = await db
    .select({
      id: exercises.id,
      conceptId: exercises.conceptId,
      kind: exercises.kind,
      prompt: exercises.prompt,
      score: max(attempts.score),
    })
    .from(exercises)
    .innerJoin(
      attempts,
      and(
        eq(attempts.exerciseId, exercises.id),
        eq(attempts.learnerId, LEARNER_ID),
        isNotNull(attempts.score),
      ),
    )
    .groupBy(exercises.id);
  const finished = finishedRows.map(({ id, conceptId, kind, prompt }) => ({
    id,
    conceptId,
    kind,
    prompt,
  }));
  for (const concept of concepts) {
    concept.finishedExercises = finished
      .filter((exercise) => exercise.conceptId === concept.id)
      .map(({ id, kind, prompt }) => ({ id, kind, prompt }));
  }
  return {
    concepts,
    others: [],
    fingerprint: graphFingerprint({
      concepts: conceptRows,
      edges: edgeRows,
      lessons: lessonRows,
    }),
    finished,
  };
}

function previewPlacements(
  change: RefactorChange,
  scope: Awaited<ReturnType<typeof readScope>>,
): ExercisePlacement[] {
  const after = [
    ...scope.concepts
      .filter(
        (concept) =>
          !change.sourceIds.includes(concept.id) ||
          change.targets.some(
            (target) => target.existingConceptId === concept.id,
          ),
      )
      .map((concept) => {
        const target = change.targets.find(
          (item) => item.existingConceptId === concept.id,
        );
        return {
          id: concept.id,
          title: target?.title ?? concept.title,
          aliases: concept.aliases,
        };
      }),
    ...change.targets
      .filter((target) => target.existingConceptId === null)
      .map((target) => ({
        id: `new:${target.title}`,
        title: target.title,
        aliases: [] as string[],
      })),
  ];
  const byId = new Map(scope.finished.map((exercise) => [exercise.id, exercise]));
  return change.exercises.flatMap((placement) => {
    const exercise = byId.get(placement.exerciseId);
    return exercise
      ? [placeFinishedExercise(exercise, placement, after)]
      : [];
  });
}

/** Asks the model for a proposal. Nothing in the graph changes here. */
export async function proposeConceptRefactor(
  input: {
    request: string;
    history: { role: "learner" | "tutor"; text: string }[];
  },
  { db = getDb(), run = runTask }: Overrides = {},
): Promise<ProposedRefactor> {
  const scope = await readScope(db);
  if (scope.concepts.length === 0) {
    return {
      reply: "There is no concept in the graph to change yet.",
      changes: [],
      fingerprint: null,
      preview: [],
    };
  }
  const output = await run("proposeRefactor", {
    request: input.request,
    history: input.history,
    concepts: scope.concepts,
    others: scope.others,
  });
  const preview = output.changes.flatMap((change) => [
    ...describeChange(change),
    ...describePlacements(previewPlacements(change, scope)),
  ]);
  return {
    reply: output.reply,
    changes: output.changes,
    fingerprint: output.changes.length > 0 ? scope.fingerprint : null,
    preview,
  };
}

async function finishedOn(
  tx: Transaction,
  conceptIds: string[],
): Promise<FinishedExercise[]> {
  if (conceptIds.length === 0) {
    return [];
  }
  const rows = await tx
    .select({
      id: exercises.id,
      conceptId: exercises.conceptId,
      kind: exercises.kind,
      prompt: exercises.prompt,
    })
    .from(exercises)
    .innerJoin(
      attempts,
      and(
        eq(attempts.exerciseId, exercises.id),
        eq(attempts.learnerId, LEARNER_ID),
        isNotNull(attempts.score),
      ),
    )
    .where(inArray(exercises.conceptId, conceptIds))
    .groupBy(exercises.id);
  return rows;
}

async function keepFinishedExercises(
  tx: Transaction,
  lessonId: string,
  placements: Map<string, ExercisePlacement>,
): Promise<void> {
  const rows = await tx
    .select({
      id: exercises.id,
      variantOfId: exercises.variantOfId,
      source: exercises.source,
    })
    .from(exercises)
    .where(eq(exercises.lessonId, lessonId));
  if (rows.length === 0) {
    return;
  }
  const ids = rows.map(({ id }) => id);
  const attempted = await tx
    .select({ exerciseId: attempts.exerciseId })
    .from(attempts)
    .where(inArray(attempts.exerciseId, ids));
  const keep = new Set(attempted.map(({ exerciseId }) => exerciseId));
  for (const row of rows) {
    if (row.variantOfId && keep.has(row.variantOfId)) {
      keep.add(row.id);
    }
  }
  for (const row of rows) {
    if (!keep.has(row.id)) {
      continue;
    }
    const placement = placements.get(row.id);
    await tx
      .update(exercises)
      .set({
        lessonId: null,
        ...(placement ? { conceptId: placement.toConceptId } : {}),
        ...(row.source === "core" || row.source === "quick_check"
          ? { source: "added" as const }
          : {}),
      })
      .where(eq(exercises.id, row.id));
  }
  const drop = ids.filter((id) => !keep.has(id));
  if (drop.length > 0) {
    await tx.delete(exercises).where(inArray(exercises.id, drop));
  }
}

async function markLessonsForRewrite(
  tx: Transaction,
  conceptIds: string[],
  elsewhere: string[],
  placements: Map<string, ExercisePlacement>,
): Promise<string[]> {
  if (conceptIds.length === 0) {
    return [];
  }
  const rows = await tx
    .select()
    .from(lessons)
    .where(inArray(lessons.conceptId, conceptIds));
  const ids: string[] = [];
  for (const lesson of rows) {
    await keepFinishedExercises(tx, lesson.id, placements);
    const cards = lesson.cards;
    const next: StoredCards | null = cards
      ? {
          ...cards,
          pendingRewrite: true,
          rewriteMaterial:
            cards.rewriteMaterial ??
            toSections(cards).map(({ title, body }) => ({ title, body })),
          elsewhere,
        }
      : null;
    await tx
      .update(lessons)
      .set({
        cards: next,
        status: "planned",
        generationStartedAt: null,
      })
      .where(eq(lessons.id, lesson.id));
    ids.push(lesson.id);
  }
  return ids;
}

async function refreshProgress(
  tx: Transaction,
  conceptIds: string[],
  before: Map<
    string,
    { state: string; fsrsCard: unknown; dueAt: Date | null }
  >,
  now: Date,
): Promise<void> {
  for (const conceptId of conceptIds) {
    const previous = before.get(conceptId);
    const mastery = await getMastery(tx, LEARNER_ID, conceptId);
    if (previous?.state === "mastered" && mastery.mastered) {
      await tx
        .update(learnerConcepts)
        .set({
          state: "mastered",
          fsrsCard: previous.fsrsCard as never,
          dueAt: previous.dueAt,
        })
        .where(
          and(
            eq(learnerConcepts.learnerId, LEARNER_ID),
            eq(learnerConcepts.conceptId, conceptId),
          ),
        );
      continue;
    }
    if (previous?.fsrsCard) {
      await tx
        .insert(learnerConcepts)
        .values({
          learnerId: LEARNER_ID,
          conceptId,
          state: mastery.mastered ? "mastered" : "learning",
          fsrsCard: previous.fsrsCard as never,
          dueAt: previous.dueAt,
        })
        .onConflictDoUpdate({
          target: [learnerConcepts.learnerId, learnerConcepts.conceptId],
          set: {
            fsrsCard: previous.fsrsCard as never,
            dueAt: previous.dueAt,
          },
        });
    }
    await updateMastery(tx, LEARNER_ID, conceptId, now);
  }
}

/**
 * Approves one change: rewriteConcepts runs first, then one transaction writes
 * the graph, moves finished exercises, and marks lessons for rewriteLesson.
 */
export async function applyConceptRefactor(
  input: {
    request: string;
    change: RefactorChange;
    fingerprint: string;
  },
  { db = getDb(), run = runTask, now = () => new Date() }: Overrides = {},
): Promise<{ lessonIds: string[]; conceptIds: string[] }> {
  const scope = await readScope(db);
  if (scope.fingerprint !== input.fingerprint) {
    throw new InputError(
      "The graph changed after this proposal. Ask the tutor again.",
    );
  }
  const rewrite = await run("rewriteConcepts", {
    request: input.request,
    concepts: scope.concepts,
    others: scope.others,
    change: input.change,
  });

  return withLearnerLock(db, LEARNER_ID, async (tx) => {
    await lockGraph(tx);
    const latest = await readScope(tx);
    if (latest.fingerprint !== input.fingerprint) {
      throw new InputError(
        "The graph changed after this proposal. Ask the tutor again.",
      );
    }
    const conceptRows = await listConcepts(tx);
    const edgeRows = await listEdges(tx);
    let planned;
    try {
      planned = planRewrite({
        change: input.change,
        rewrite,
        concepts: conceptRows,
        edges: edgeRows,
      });
    } catch (error) {
      throw new InputError(
        error instanceof RefactorError
          ? error.message
          : "That change cannot be applied.",
      );
    }
    for (const note of planned.skipped) {
      console.warn(note);
    }

    const before = new Map(
      (
        await tx
          .select()
          .from(learnerConcepts)
          .where(eq(learnerConcepts.learnerId, LEARNER_ID))
      ).map((row) => [
        row.conceptId,
        { state: row.state, fsrsCard: row.fsrsCard, dueAt: row.dueAt },
      ]),
    );

    const mergeTargetId =
      input.change.kind === "merge"
        ? (input.change.targets[0]?.existingConceptId ?? null)
        : null;
    await writeRefactorGraph(tx, planned.plan);

    const remaining = await listConcepts(tx);
    const finished = await finishedOn(tx, input.change.sourceIds);
    const byId = new Map(finished.map((exercise) => [exercise.id, exercise]));
    const placements = new Map(
      input.change.exercises.flatMap((item) => {
        const exercise = byId.get(item.exerciseId);
        return exercise
          ? [[exercise.id, placeFinishedExercise(exercise, item, remaining)] as const]
          : [];
      }),
    );
    for (const placement of placements.values()) {
      await tx
        .update(exercises)
        .set({
          conceptId: placement.toConceptId,
          ...(placement.fits ? {} : { lessonId: null }),
        })
        .where(eq(exercises.id, placement.exerciseId));
    }

    const elsewhere = input.change.targets.map(({ title }) => title);
    const lessonIds = await markLessonsForRewrite(
      tx,
      planned.plan.rewrittenIds,
      elsewhere,
      placements,
    );
    await removeRefactorSources(tx, planned.plan.removedIds, mergeTargetId);
    await writeRefactorEdges(tx, planned.plan.edges);
    await refreshProgress(
      tx,
      planned.plan.rewrittenIds,
      before,
      now(),
    );
    return { lessonIds, conceptIds: planned.plan.rewrittenIds };
  });
}

/** Plans a rewritten concept, using a one-lesson fallback when fixtures lack it. */
export async function planRewrittenConcept(
  conceptId: string,
  overrides: Overrides = {},
): Promise<void> {
  const { db = getDb() } = overrides;
  try {
    await planConcept(conceptId, overrides);
  } catch (error) {
    if (!(error instanceof MissingFixtureError)) {
      throw error;
    }
    const [concept] = (await listConcepts(db)).filter(
      (item) => item.id === conceptId,
    );
    if (!concept) {
      throw error;
    }
    const existing = await listCoreLessons(db, conceptId);
    if (existing.length === 0) {
      await insertPlan(db, conceptId, [
        `State ${concept.title} and a case where it fails.`,
      ]);
    }
  }
}

/** Gives unwritten lessons of a rewritten concept the old cards as material. */
export async function prepareRewrittenLessons(
  conceptIds: string[],
  sourceLessonIds: string[],
  elsewhere: string[],
  { db = getDb() }: Overrides = {},
): Promise<string[]> {
  const source = (await listLessons(db)).filter((lesson) =>
    sourceLessonIds.includes(lesson.id),
  );
  const material = source.flatMap((lesson) =>
    lesson.cards?.rewriteMaterial ??
    (lesson.cards
      ? toSections(lesson.cards).map(({ title, body }) => ({ title, body }))
      : []),
  );
  const ids = [...sourceLessonIds];
  for (const conceptId of conceptIds) {
    for (const lesson of await listCoreLessons(db, conceptId)) {
      if (lesson.cards?.pendingRewrite || lesson.cards) {
        continue;
      }
      await db
        .update(lessons)
        .set({
          cards: {
            hook: "This lesson is being rewritten.",
            cards: [
              { title: "One", body: "The rewrite is in progress." },
              { title: "Two", body: "The rewrite is in progress." },
              { title: "Three", body: "The rewrite is in progress." },
            ],
            recap: "This lesson is being rewritten.",
            nextPreview: null,
            corrections: [],
            pendingRewrite: true,
            rewriteMaterial: material,
            elsewhere,
          },
          status: "planned",
        })
        .where(eq(lessons.id, lesson.id));
      ids.push(lesson.id);
    }
  }
  return ids;
}

/**
 * Continues a rewrite that was saved but not generated. A refresh during apply
 * can leave lessons marked `pendingRewrite` and `planned`, with no job running.
 */
export async function claimPendingRewrites(
  conceptId?: string,
  { db = getDb(), now = () => new Date(), ...overrides }: Overrides = {},
): Promise<LessonJob[]> {
  const rows = (await listLessons(db)).filter(
    (lesson) =>
      lesson.cards?.pendingRewrite &&
      (conceptId === undefined || lesson.conceptId === conceptId),
  );
  if (rows.length === 0) {
    return [];
  }
  const conceptIds = [...new Set(rows.map((lesson) => lesson.conceptId))];
  for (const id of conceptIds) {
    await planRewrittenConcept(id, { db, ...overrides });
  }
  const elsewhere = rows[0]?.cards?.elsewhere ?? [];
  await prepareRewrittenLessons(
    conceptIds,
    rows.map((lesson) => lesson.id),
    elsewhere,
    { db },
  );
  const pending = (await listLessons(db)).filter(
    (lesson) =>
      lesson.cards?.pendingRewrite &&
      (conceptId === undefined || lesson.conceptId === conceptId),
  );
  const claimedAt = now();
  const jobs: LessonJob[] = [];
  for (const lesson of pending) {
    await refreshLessonStatus(db, lesson.id, claimedAt);
    const job = await claimLesson(db, lesson.id, claimedAt);
    if (job) {
      jobs.push(job);
    }
  }
  return jobs;
}

/** Claims waiting rewrites and writes them. Used after a refresh during apply. */
export async function resumePendingRewrites(
  conceptId?: string,
  overrides: Overrides = {},
): Promise<void> {
  const jobs = await claimPendingRewrites(conceptId, overrides);
  await Promise.all(jobs.map((job) => generateLesson(job, overrides)));
}

export async function rewriteMaterialFor(
  db: Db,
  lessonId: string,
): Promise<{
  material: { title: string; body: string }[];
  elsewhere: string[];
} | null> {
  const [lesson] = await db
    .select()
    .from(lessons)
    .where(eq(lessons.id, lessonId));
  if (!lesson?.cards?.pendingRewrite) {
    return null;
  }
  return {
    material:
      lesson.cards.rewriteMaterial ??
      toSections(lesson.cards).map(({ title, body }) => ({ title, body })),
    elsewhere: lesson.cards.elsewhere ?? [],
  };
}

void getLearner;
