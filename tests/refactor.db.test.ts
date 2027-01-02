import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { insertAddedExercises } from "@/db/queries/exercises";
import { insertSeedTarget, listConcepts } from "@/db/queries/graph";
import {
  getLesson,
  listCoreLessons,
  readTutorRewriteWork,
} from "@/db/queries/lessons";
import { getMastery } from "@/db/queries/motivation";
import { attempts, concepts, exercises, learnerConcepts } from "@/db/schema";
import { LEARNER_ID } from "@/domain/constants";
import { firstCard, toStoredCard } from "@/domain/review";
import { submitAttempt } from "@/server/exercises";
import { loadLessonView } from "@/server/lesson-view";
import { generateLesson, startNextLesson } from "@/server/lessons";
import {
  applyConceptRefactor,
  planRewrittenConcept,
  proposeConceptRefactor,
  resumePendingRewrites,
} from "@/server/refactor";
import { server, useTestDb } from "./test-db";

describe.skipIf(!server)("concept rewrite, on Postgres", () => {
  const getTestDb = useTestDb();
  let db: Db;
  let logged: ReturnType<typeof spyOn>;

  beforeAll(() => {
    db = getTestDb();
  });
  beforeEach(async () => {
    await db.delete(concepts);
    logged = spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => logged.mockRestore());

  async function openAbsoluteValue() {
    const { concept } = await insertSeedTarget(db, {
      learnerId: LEARNER_ID,
      seedText: "Absolute Value",
      proposal: {
        title: "Absolute Value",
        aliases: [],
        summary: "s",
        level: "middle",
        domain: "arithmetic",
      },
    });
    const started = await startNextLesson(concept.id, { db });
    await generateLesson(started!.job!, { db });
    const view = (await loadLessonView(started!.sessionId, { db }))!;
    return { concept, view };
  }

  async function finishCore(view: {
    exercises: { id: string; afterCard: number | null }[];
  }) {
    const core = view.exercises.find(({ afterCard }) => afterCard === null)!;
    await submitAttempt(
      { exerciseId: core.id, answer: "7", hintsUsed: 0 },
      { db },
    );
    return core.id;
  }

  async function addFinished(conceptId: string, prompt: string): Promise<string> {
    await insertAddedExercises(db, conceptId, [
      {
        key: prompt,
        kind: "numeric",
        prompt,
        options: null,
        afterCard: null,
        difficulty: 1,
        hints: [],
        answerKey: {
          solution: "1",
          correctOption: null,
          numericValue: 1,
          tolerance: 0,
        },
        rubric: [],
      },
    ]);
    const [row] = await db
      .select({ id: exercises.id })
      .from(exercises)
      .where(eq(exercises.prompt, prompt));
    await submitAttempt(
      { exerciseId: row.id, answer: "1", hintsUsed: 0 },
      { db },
    );
    return row.id;
  }

  test("a finished exercise stays on a revised concept, with mastery and reviews", async () => {
    const { concept, view } = await openAbsoluteValue();
    const exerciseId = await finishCore(view);
    await addFinished(concept.id, "Compute the Absolute Value of -3.");
    const card = await firstCard(concept.id, new Date());
    await db
      .insert(learnerConcepts)
      .values({
        learnerId: LEARNER_ID,
        conceptId: concept.id,
        state: "mastered",
        fsrsCard: toStoredCard(card),
        dueAt: card.dueAt,
      })
      .onConflictDoUpdate({
        target: [learnerConcepts.learnerId, learnerConcepts.conceptId],
        set: {
          state: "mastered",
          fsrsCard: toStoredCard(card),
          dueAt: card.dueAt,
        },
      });

    const proposed = await proposeConceptRefactor(
      { request: "Please revise Absolute Value.", history: [] },
      { db },
    );
    expect(proposed.changes).toHaveLength(1);
    expect(proposed.preview.some((line) => line.includes("stays on"))).toBe(
      true,
    );
    await applyConceptRefactor(
      {
        request: "Please revise Absolute Value.",
        change: proposed.changes[0],
        fingerprint: proposed.fingerprint!,
      },
      { db },
    );

    const [exercise] = await db
      .select()
      .from(exercises)
      .where(eq(exercises.id, exerciseId));
    expect(exercise.conceptId).toBe(concept.id);
    const scored = await db
      .select()
      .from(attempts)
      .where(eq(attempts.exerciseId, exerciseId));
    expect(scored[0]?.score).not.toBeNull();

    const [progress] = await db
      .select()
      .from(learnerConcepts)
      .where(eq(learnerConcepts.conceptId, concept.id));
    expect(progress.state).toBe("mastered");
    expect(progress.fsrsCard).toBeTruthy();
    expect(progress.dueAt).toBeTruthy();
    expect((await getMastery(db, LEARNER_ID, concept.id)).exercises).toBeGreaterThan(
      0,
    );
  });

  test("a finished exercise moves to the concept it still tests", async () => {
    const { concept } = await openAbsoluteValue();
    const exerciseId = await addFinished(
      concept.id,
      "What is the Distance From Zero of -4?",
    );
    const proposed = await proposeConceptRefactor(
      {
        request: "Distance From Zero should be its own topic.",
        history: [],
      },
      { db },
    );
    expect(proposed.preview.some((line) => line.includes("moves to"))).toBe(
      true,
    );
    const applied = await applyConceptRefactor(
      {
        request: "Distance From Zero should be its own topic.",
        change: proposed.changes[0],
        fingerprint: proposed.fingerprint!,
      },
      { db },
    );
    for (const conceptId of applied.conceptIds) {
      await planRewrittenConcept(conceptId, { db });
    }
    const created = (await listConcepts(db)).find(
      (item) => item.title === "Distance From Zero",
    )!;
    const [exercise] = await db
      .select()
      .from(exercises)
      .where(eq(exercises.id, exerciseId));
    expect(exercise.conceptId).toBe(created.id);
    const scored = await db
      .select()
      .from(attempts)
      .where(eq(attempts.exerciseId, exerciseId));
    expect(scored).toHaveLength(1);
    expect(scored[0].score).toBeGreaterThan(0);
  });

  test("a finished exercise that no longer fits is kept and named in the proposal", async () => {
    const { concept } = await openAbsoluteValue();
    const exerciseId = await addFinished(
      concept.id,
      "Add the Complex Number 1+i to 2-i.",
    );
    const proposed = await proposeConceptRefactor(
      {
        request: "Distance From Zero should be its own topic.",
        history: [],
      },
      { db },
    );
    expect(
      proposed.preview.some((line) => line.includes("fits no remaining concept")),
    ).toBe(true);
    await applyConceptRefactor(
      {
        request: "Distance From Zero should be its own topic.",
        change: proposed.changes[0],
        fingerprint: proposed.fingerprint!,
      },
      { db },
    );
    const [exercise] = await db
      .select()
      .from(exercises)
      .where(eq(exercises.id, exerciseId));
    expect(exercise).toBeTruthy();
    expect(exercise.conceptId).toBeNull();
    const scored = await db
      .select()
      .from(attempts)
      .where(eq(attempts.exerciseId, exerciseId));
    expect(scored).toHaveLength(1);
    expect(scored[0].score).not.toBeNull();
  });

  test("opening a concept starts a rewrite that apply left planned", async () => {
    const { concept } = await openAbsoluteValue();
    const proposed = await proposeConceptRefactor(
      { request: "Please revise Absolute Value.", history: [] },
      { db },
    );
    await applyConceptRefactor(
      {
        request: "Please revise Absolute Value.",
        change: proposed.changes[0],
        fingerprint: proposed.fingerprint!,
      },
      { db },
    );
    const [before] = await listCoreLessons(db, concept.id);
    expect(before.status).toBe("planned");
    expect(before.cards?.pendingRewrite).toBe(true);

    await resumePendingRewrites(concept.id, { db });

    const after = (await getLesson(db, before.id))!;
    expect(after.status).toBe("ready");
    expect(after.cards?.pendingRewrite).toBeUndefined();
  });

  test("the tutor rewrite status stays busy until rewritten lessons are ready", async () => {
    const { concept } = await openAbsoluteValue();
    const proposed = await proposeConceptRefactor(
      { request: "Please revise Absolute Value.", history: [] },
      { db },
    );
    await applyConceptRefactor(
      {
        request: "Please revise Absolute Value.",
        change: proposed.changes[0],
        fingerprint: proposed.fingerprint!,
      },
      { db },
    );
    const [lesson] = await listCoreLessons(db, concept.id);
    const waiting = await readTutorRewriteWork(db, new Date());
    expect(waiting.rewriting).toBe(true);
    expect(waiting.lessonIds).toContain(lesson.id);

    await resumePendingRewrites(concept.id, { db });

    const done = await readTutorRewriteWork(db, new Date(), [lesson.id]);
    expect(done).toEqual({ rewriting: false, remaining: 0, lessonIds: [] });
  });
});
