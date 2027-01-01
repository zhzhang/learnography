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
import { listAddedExercises } from "@/db/queries/exercises";
import {
  insertDetourTarget,
  insertSeedTarget,
  listConcepts,
} from "@/db/queries/graph";
import {
  conceptEdges,
  concepts,
  attempts,
  detours,
  exercises,
  learnerConcepts,
  learningSessions,
  lessons,
} from "@/db/schema";
import { LEARNER_ID, type Level } from "@/domain/constants";
import { coreStep, STALL_MS } from "@/domain/lesson";
import type { HelpView } from "@/domain/stuck";
import { runTask, TaskStoppedError } from "@/llm/run";
import type { TaskInput, TaskName, TaskOutput } from "@/llm/tasks";
import {
  addExercises,
  disputeAttempt,
  submitAttempt,
} from "@/server/exercises";
import { loadLessonView } from "@/server/lesson-view";
import { finishSession, generateLesson, startNextLesson } from "@/server/lessons";
import {
  getHelp,
  leaveDetour,
  prepareDetour,
  retryVariant,
  writeVariant,
} from "@/server/stuck";
import { getLessonSession } from "@/db/queries/lessons";
import { PROOF_CASES } from "../scripts/proof-cases";
import { server, useTestDb } from "./test-db";

const WRONG = "$x$";
/** Full marks on the saved exercises, and on their variants. */
const CLOSED_PROOF =
  "Take a sequence in both sets, so in every one. Each set is closed, so it contains the limit.";
const LIMIT_PROOF =
  "Let $epsilon > 0$. Choose $N$ large. For all $n >= N$ the distance is less.";
const HILBERT_PROOF = `${PROOF_CASES[0].answer} The map is continuous.`;

type Input = { [N in TaskName]: TaskInput<N> };
type Fake = { [N in TaskName]?: (input: Input[N]) => TaskOutput<N> };

/** `runTask` in fixture mode that records its calls and can replace outputs. */
function recorded(fakes: Fake = {}) {
  const calls: { task: TaskName; input: unknown }[] = [];
  const run = (async (task: TaskName, input: never, options) => {
    calls.push({ task, input });
    const fake = fakes[task];
    return fake ? fake(input) : runTask(task, input, options);
  }) as typeof runTask;
  return {
    run,
    names: () => calls.map(({ task }) => task),
    inputs: <N extends TaskName>(name: N) =>
      calls.flatMap(({ task, input }) =>
        task === name ? [input as Input[N]] : [],
      ),
  };
}

const down = (): never => {
  throw new Error("The model is down");
};

describe.skipIf(!server)("getting unstuck, on Postgres", () => {
  const getTestDb = useTestDb();
  let db: Db;
  let silenced: ReturnType<typeof spyOn>[];
  beforeAll(() => {
    db = getTestDb();
  });
  beforeEach(async () => {
    await db.delete(concepts);
    silenced = [
      spyOn(console, "error").mockImplementation(() => {}),
      spyOn(console, "warn").mockImplementation(() => {}),
    ];
  });
  afterEach(() => silenced.forEach((spy) => spy.mockRestore()));

  async function addConcept(title: string, level: Level = "grad") {
    const { concept } = await insertSeedTarget(db, {
      learnerId: LEARNER_ID,
      seedText: title,
      proposal: { title, aliases: [], summary: "s", level, domain: "d" },
    });
    return concept.id;
  }

  /** What a reload of the lesson page reads. */
  const reload = async (sessionId: string, now?: () => Date) => {
    const view = (await loadLessonView(sessionId, { db, now }))!;
    const core = view.exercises.find(({ afterCard }) => afterCard === null)!;
    return { view, core, progress: view.progress[core?.id] };
  };

  async function openLesson(title = "Hilbert Space", level: Level = "grad") {
    const conceptId = await addConcept(title, level);
    const { sessionId, job } = (await startNextLesson(conceptId, { db }))!;
    await generateLesson(job!, { db });
    return { conceptId, sessionId, ...(await reload(sessionId)) };
  }

  const submit = (
    exerciseId: string,
    answer: string,
    seen?: string | null,
    run = runTask,
  ) => submitAttempt({ exerciseId, answer, hintsUsed: 0, seen }, { db, run });
  const help = (
    exerciseId: string,
    seen: string | null,
    run = runTask,
    asked: Parameters<typeof getHelp>[0]["asked"] = null,
  ) => getHelp({ exerciseId, seen, asked }, { db, run });
  const ask = (note: string | null = null, draft = "") => ({
    draft,
    note,
    hintsUsed: 0,
  });

  /** Misses twice and lets the app react, as the exercise card does. */
  async function failTwice(exerciseId: string, run = runTask, last = "$y$") {
    await submit(exerciseId, WRONG, null);
    const { seen, help: offered } = await submit(exerciseId, last);
    expect(offered).toEqual({ kind: "needed" });
    return help(exerciseId, seen, run);
  }

  const detourOf = (view: HelpView | null | undefined) => {
    if (view?.kind !== "detour" || !view.sessionId) {
      throw new Error(`Expected a detour, got ${JSON.stringify(view)}`);
    }
    return { ...view, sessionId: view.sessionId };
  };

  /** Opens a detour that is ready to learn. */
  async function openDetour(exerciseId: string) {
    const { progress, opened } = await failTwice(exerciseId);
    await prepareDetour(opened!, { db });
    const detour = detourOf(progress.help);
    return { ...detour, ...(await reload(detour.sessionId)) };
  }

  const statuses = async () =>
    Object.fromEntries(
      (
        await db
          .select({ title: concepts.title, status: detours.status })
          .from(detours)
          .innerJoin(concepts, eq(concepts.id, detours.toConceptId))
      ).map(({ title, status }) => [title, status]),
    );

  describe("a detour", () => {
    test("two misses on a prerequisite gap open an upstream lesson, and a pass returns to a variant", async () => {
      const { conceptId, sessionId, core } = await openLesson();
      const { run, inputs } = recorded();
      const { progress, opened } = await failTwice(core.id, run);
      expect(progress.help).toMatchObject({
        kind: "detour",
        concept: "Closed Set",
        gap: expect.stringContaining("closed"),
      });
      expect(inputs("diagnoseGap")).toHaveLength(1);

      // The concept and its edge exist before any lesson is written.
      const [edge] = await db.select().from(conceptEdges);
      expect(edge).toMatchObject({
        conceptId,
        prerequisiteId: opened!.target.id,
      });
      const { sessionId: detourSession } = detourOf(progress.help);
      expect((await reload(detourSession)).view.status).toBe("generating");

      await prepareDetour(opened!, { db, run });
      expect(inputs("writeCards")[0].gap).toEqual({
        missing: opened!.lesson.lesson.objective,
        exercise: core.prompt,
        answers: [WRONG, "$y$"],
        note: null,
      });
      const detour = await reload(detourSession);
      expect(detour.view).toMatchObject({
        status: "ready",
        detour: {
          status: "active",
          origins: [{ title: "Hilbert Space", href: `/learn/${sessionId}` }],
        },
      });
      // The variant exists by now, but the learner must not see it yet.
      expect((await reload(sessionId)).core.id).toBe(core.id);

      const passed = await submit(detour.core.id, CLOSED_PROOF);
      expect(passed.passed).toBe(true);
      expect(await statuses()).toEqual({ "Closed Set": "passed" });
      const ended = await reload(detourSession);
      expect(ended.view.detour?.status).toBe("passed");
      expect(ended.view.completed).toBe(true);

      const back = await reload(sessionId);
      expect(back.core).toMatchObject({ variantOfId: core.id, kind: core.kind });
      expect(back.core.prompt).not.toBe(core.prompt);
      expect(back.progress).toBeUndefined();
      expect(back.view.currentStep).toBe(coreStep(4));
      expect(back.view.completed).toBe(false);
      expect((await submit(back.core.id, HILBERT_PROOF)).passed).toBe(true);
    });

    test("the target is expanded on demand, within the graph rules", async () => {
      const { core } = await openLesson();
      await openDetour(core.id);
      const titles = (await listConcepts(db)).map(({ title }) => title);
      expect(titles.sort()).toEqual([
        "Closed Set",
        "Hilbert Space",
        "Limit of a Sequence",
        "Metric Space",
      ]);
      expect(await db.select().from(conceptEdges)).toHaveLength(3);
    });

    test("a concept that is already upstream is reused without a second edge", async () => {
      const { conceptId, core } = await openLesson();
      const closed = await addConcept("Closed set", "undergrad");
      const between = await addConcept("Subspace", "undergrad");
      await db.insert(conceptEdges).values([
        { conceptId, prerequisiteId: between, reason: "r" },
        { conceptId: between, prerequisiteId: closed, reason: "r" },
      ]);
      const { opened } = await failTwice(core.id);
      expect(opened?.target.id).toBe(closed);
      expect(await db.select().from(conceptEdges)).toHaveLength(2);
    });

    test("a target that the graph rules reject becomes a re-explanation", async () => {
      const { conceptId, core } = await openLesson();
      const closed = await addConcept("Closed Set", "undergrad");
      await submit(core.id, WRONG);
      const { seen } = await submit(core.id, "$y$");
      const { run, names } = recorded({
        diagnoseGap: () => ({
          evidence: "e",
          cause: "prerequisite",
          gap: "g",
          existingConceptId: closed,
          newConcept: null,
        }),
        reteach: () => ({ title: "t", body: "b" }),
      });
      // It is downstream by the time the detour is saved.
      await db
        .insert(conceptEdges)
        .values({ conceptId: closed, prerequisiteId: conceptId, reason: "r" });
      const { progress, opened } = await help(core.id, seen, run);
      expect(opened).toBeNull();
      expect(progress.help?.kind).toBe("explained");
      expect(names()).toEqual(["diagnoseGap", "reteach"]);
      expect(await db.select().from(detours)).toHaveLength(0);
      expect(
        await insertDetourTarget(db, conceptId, {
          existingConceptId: conceptId,
          newConcept: null,
          reason: "r",
        }),
      ).toBeNull();
    });

    test("two levels unwind in order, each time from the database alone", async () => {
      const outer = await openLesson();
      const first = await openDetour(outer.core.id);
      const second = await openDetour(first.core.id);
      expect(second.concept).toBe("Limit of a Sequence");
      expect(second.view.detour?.origins).toEqual([
        { title: "Hilbert Space", href: `/learn/${outer.sessionId}` },
        { title: "Closed Set", href: `/learn/${first.sessionId}` },
      ]);

      await submit(second.core.id, LIMIT_PROOF);
      expect(await statuses()).toEqual({
        "Closed Set": "active",
        "Limit of a Sequence": "passed",
      });
      // The outer exercise still waits. Only the middle one has a new version.
      const stillWaiting = await reload(outer.sessionId);
      expect(stillWaiting.core.id).toBe(outer.core.id);
      expect(stillWaiting.progress.help?.kind).toBe("detour");
      const middle = await reload(first.sessionId);
      expect(middle.core.variantOfId).toBe(first.core.id);
      expect(middle.view.currentStep).toBe(coreStep(3));
      expect(middle.view.detour?.status).toBe("active");

      await submit(middle.core.id, CLOSED_PROOF);
      expect(await statuses()).toEqual({
        "Closed Set": "passed",
        "Limit of a Sequence": "passed",
      });
      const back = await reload(outer.sessionId);
      expect(back.core.variantOfId).toBe(outer.core.id);
    });

    test("a detour from a practice exercise returns to the concept page", async () => {
      const conceptId = await addConcept("Hilbert Space");
      const { lessonId } = (await openLesson("Hilbert Space")).view;
      // The saved exercise, as if "Add exercises" had written it.
      const [core] = await db
        .update(exercises)
        .set({ lessonId: null, source: "added" })
        .where(eq(exercises.lessonId, lessonId))
        .returning()
        .then((rows) => rows.filter(({ afterCard }) => afterCard === null));
      const detour = await openDetour(core.id);
      expect(detour.view.detour?.origins).toEqual([
        { title: "Hilbert Space", href: `/concepts/${conceptId}` },
      ]);
      await submit(detour.core.id, CLOSED_PROOF);
      const added = await listAddedExercises(db, conceptId);
      expect(added.some(({ variantOfId }) => variantOfId === core.id)).toBe(true);
    });

    test("the exercise waits while its detour is open", async () => {
      const { core } = await openLesson();
      await openDetour(core.id);
      await expect(submit(core.id, "$z$")).rejects.toThrow("side quest");
      const rows = await db.select().from(attempts);
      expect(rows).toHaveLength(2);
    });

    test("a detour lesson completes with a pass, not with an attempt", async () => {
      const { core } = await openLesson();
      const detour = await openDetour(core.id);
      await submit(detour.core.id, WRONG);
      const session = (await getLessonSession(
        db,
        LEARNER_ID,
        detour.sessionId,
      ))!;
      expect(await finishSession(session, true, { db })).toBe(false);
      expect(await statuses()).toEqual({ "Closed Set": "active" });
    });

    test("a quick check has no stuck flow", async () => {
      const { view } = await openLesson();
      const quick = view.exercises[0];
      await submit(quick.id, "0");
      const { help: offered, seen } = await submit(quick.id, "0");
      expect(offered).toBeNull();
      await expect(help(quick.id, seen)).rejects.toThrow("quick check");
    });
  });

  describe("double submits and two tabs", () => {
    test("one answer sent twice counts once", async () => {
      const { core } = await openLesson();
      await Promise.all([
        submit(core.id, WRONG, null),
        submit(core.id, WRONG, null),
      ]);
      await submit(core.id, WRONG, null);
      const { progress } = await reload(
        (await db.select().from(learningSessions))[0].id,
      );
      expect(progress).toMatchObject({ attempts: 1, help: null });
      // After the learner saw the grade, the same answer is a new attempt.
      const again = await submit(core.id, WRONG, progress.seen);
      expect(again).toMatchObject({ attempts: 2, help: { kind: "needed" } });
    });

    test("parallel requests open one detour", async () => {
      const { core } = await openLesson();
      await submit(core.id, WRONG);
      const { seen } = await submit(core.id, "$y$");
      const results = await Promise.all(
        Array.from({ length: 4 }, () => help(core.id, seen)),
      );
      expect(results.filter(({ opened }) => opened)).toHaveLength(1);
      expect(new Set(results.map((r) => detourOf(r.progress.help).detourId)).size)
        .toBe(1);
      expect(await db.select().from(detours)).toHaveLength(1);
      expect(
        (await db.select().from(lessons)).filter(({ kind }) => kind === "detour"),
      ).toHaveLength(1);
    });

    test("parallel stuck clicks save one row", async () => {
      const { core } = await openLesson();
      const asked = ask("I do not know what closed means");
      const results = await Promise.all([
        help(core.id, null, runTask, asked),
        help(core.id, null, runTask, asked),
      ]);
      expect(results.filter(({ opened }) => opened)).toHaveLength(1);
      expect(await db.select().from(attempts)).toHaveLength(1);
    });

    test("an old tab changes nothing and makes no paid call", async () => {
      const { core } = await openLesson();
      const { seen: old } = await submit(core.id, WRONG);
      await submit(core.id, "$y$");
      const { run, names } = recorded();
      const { progress, opened } = await help(core.id, old, run, ask());
      expect(opened).toBeNull();
      expect(progress.help).toEqual({ kind: "needed" });
      expect(names()).toEqual([]);
    });

    test("parallel passes complete a detour once, and a late one changes nothing", async () => {
      const { sessionId, core } = await openLesson();
      const detour = await openDetour(core.id);
      await Promise.all([
        submit(detour.core.id, CLOSED_PROOF, null),
        submit(detour.core.id, CLOSED_PROOF, null),
        submit(detour.core.id, `${CLOSED_PROOF} Done.`, null),
      ]);
      const [ended] = await db.select().from(detours);
      expect(ended.status).toBe("passed");
      const back = await reload(sessionId);

      await db.update(learningSessions).set({ currentStep: 2 });
      await submit(detour.core.id, `${CLOSED_PROOF} Again.`);
      await leaveDetour(detour.detourId, { db });
      const [after] = await db.select().from(detours);
      expect(after).toEqual(ended);
      expect((await reload(sessionId)).view.currentStep).toBe(2);
      expect((await reload(sessionId)).core.id).toBe(back.core.id);
    });

    test("the database refuses a second active detour for an exercise", async () => {
      const { core } = await openLesson();
      await openDetour(core.id);
      const [{ id, ...copy }] = await db.select().from(detours);
      expect(id).toBeString();
      await expect(
        db
          .insert(detours)
          .values(copy)
          .then(() => null),
      ).rejects.toThrow();
    });
  });

  describe("I am stuck", () => {
    test("works without an attempt and passes the draft and the note on", async () => {
      const { core } = await openLesson();
      const { run, inputs } = recorded();
      const { progress, opened } = await help(
        core.id,
        null,
        run,
        ask("What does closed mean?", "$M$"),
      );
      expect(inputs("diagnoseGap")[0]).toMatchObject({
        note: "What does closed mean?",
        attempts: [{ answer: "$M$" }],
        upstreamOnly: false,
      });
      expect(opened?.target.title).toBe("Closed Set");
      // It is not an attempt, so it does not open the solution.
      expect(progress).toMatchObject({
        attempts: 0,
        canOpenSolution: false,
        latest: null,
      });
      const [row] = await db.select().from(attempts);
      expect(row).toMatchObject({ score: null, answerSource: "$M$" });
    });

    test("a blank draft is not an answer", async () => {
      const { core } = await openLesson();
      const { run, inputs } = recorded();
      await help(core.id, null, run, ask(null, "$ $"));
      expect(inputs("diagnoseGap")[0].attempts).toEqual([]);
    });
  });

  describe("without a detour", () => {
    const diagnosis = (cause: "slip" | "current_concept") => () => ({
      evidence: "the key says closed",
      cause,
      gap: "Check the last step.",
      existingConceptId: null,
      newConcept: null,
    });

    test("a slip gets a hint, and a second slip gets a re-explanation", async () => {
      const { core } = await openLesson();
      const { run, names, inputs } = recorded({ diagnoseGap: diagnosis("slip") });
      const first = await failTwice(core.id, run);
      expect(first.progress.help).toEqual({
        kind: "slip",
        gap: "Check the last step.",
      });
      expect(names()).toEqual(["diagnoseGap"]);

      const { seen } = await submit(core.id, "$z$");
      const second = await help(core.id, seen, run);
      expect(second.progress.help?.kind).toBe("explained");
      expect(inputs("reteach")[0].answers).toEqual([WRONG, "$y$", "$z$"]);
    });

    test("a third miss after a re-explanation opens a detour", async () => {
      const { sessionId, core } = await openLesson();
      const { run, inputs } = recorded();
      await submit(core.id, WRONG);
      const miss = await submit(core.id, "$M$ is closed.");
      const first = await help(core.id, miss.seen, run);
      expect(first.progress.help).toMatchObject({
        kind: "explained",
        explanation: { title: expect.any(String) },
      });
      // It is still there after a reload.
      expect((await reload(sessionId)).progress.help).toEqual(
        first.progress.help,
      );

      const { seen } = await submit(core.id, "$M$ is closed, again.");
      const { progress } = await help(core.id, seen, run);
      expect(inputs("diagnoseGap").map((i) => i.upstreamOnly)).toEqual([
        false,
        true,
      ]);
      expect(progress.help?.kind).toBe("detour");
    });

    test("a foundational concept is explained again, and never gets a detour", async () => {
      const { core } = await openLesson("Absolute Value", "middle");
      const { run, inputs } = recorded();
      await submit(core.id, WRONG);
      const miss = await submit(core.id, "What is a negative number?");
      await help(core.id, miss.seen, run);
      const { seen } = await submit(core.id, "A negative number, again.");
      const { progress, opened } = await help(core.id, seen, run);
      expect(opened).toBeNull();
      expect(progress.help?.kind).toBe("explained");
      expect(inputs("diagnoseGap")[1].upstreamOnly).toBe(false);
      expect(inputs("reteach")[1].earlier).toHaveLength(1);
      expect(await db.select().from(detours)).toHaveLength(0);
      expect(await db.select().from(concepts)).toHaveLength(1);
    });

    test("nothing is saved when the model fails, and the learner can ask again", async () => {
      const { sessionId, core } = await openLesson();
      const { seen } = await submit(core.id, WRONG).then(() =>
        submit(core.id, "$M$ is closed."),
      );
      for (const task of ["diagnoseGap", "reteach"] as const) {
        const { run } = recorded({ [task]: down });
        await expect(help(core.id, seen, run)).rejects.toThrow("down");
        expect((await reload(sessionId)).progress.help).toEqual({
          kind: "needed",
        });
      }
      const { progress } = await help(core.id, seen);
      expect(progress.help?.kind).toBe("explained");
    });
  });

  describe("I already know this", () => {
    test("marks the concept known, ends the detour without credit and returns", async () => {
      const { sessionId, core } = await openLesson();
      const detour = await openDetour(core.id);
      expect(await leaveDetour(detour.detourId, { db })).toBe(
        `/learn/${sessionId}`,
      );
      expect(await statuses()).toEqual({ "Closed Set": "already_known" });
      const [{ toConceptId }] = await db.select().from(detours);
      const known = await db
        .select()
        .from(learnerConcepts)
        .where(eq(learnerConcepts.conceptId, toConceptId));
      expect(known[0].state).toBe("known");
      expect((await reload(detour.sessionId)).view.completed).toBe(false);
      expect((await reload(sessionId)).core.variantOfId).toBe(core.id);
    });

    test("does not take mastery away", async () => {
      const { core } = await openLesson();
      const detour = await openDetour(core.id);
      const [{ toConceptId }] = await db.select().from(detours);
      const values = { learnerId: LEARNER_ID, conceptId: toConceptId };
      await db
        .insert(learnerConcepts)
        .values({ ...values, state: "mastered" })
        .onConflictDoUpdate({
          target: [learnerConcepts.learnerId, learnerConcepts.conceptId],
          set: { state: "mastered" },
        });
      await leaveDetour(detour.detourId, { db });
      const [{ state }] = await db
        .select()
        .from(learnerConcepts)
        .where(eq(learnerConcepts.conceptId, toConceptId));
      expect(state).toBe("mastered");
    });

    test("leaving the outer detour ends the inner one, but does not call it known", async () => {
      const outer = await openLesson();
      const first = await openDetour(outer.core.id);
      await openDetour(first.core.id);
      await leaveDetour(first.detourId, { db });
      expect(await statuses()).toEqual({
        "Closed Set": "already_known",
        "Limit of a Sequence": "already_known",
      });
      const limit = (await listConcepts(db)).find(
        ({ title }) => title === "Limit of a Sequence",
      )!;
      const states = await db
        .select()
        .from(learnerConcepts)
        .where(eq(learnerConcepts.conceptId, limit.id));
      expect(states.map(({ state }) => state)).not.toContain("known");
      expect((await reload(outer.sessionId)).core.variantOfId).toBe(
        outer.core.id,
      );
    });

    test("a later diagnosis hears about it", async () => {
      const { sessionId, core } = await openLesson();
      await leaveDetour((await openDetour(core.id)).detourId, { db });
      const { core: variant } = await reload(sessionId);
      const { run, inputs } = recorded();
      const { progress } = await failTwice(variant.id, run);
      expect(inputs("diagnoseGap")[0].detours).toEqual([
        { concept: "Closed Set", outcome: "already_known" },
      ]);
      expect(progress.help?.kind).toBe("detour");
      // The variant failed too, so it waits for its own variant.
      expect((await reload(sessionId)).core.id).toBe(variant.id);
    });
  });

  describe("disputes", () => {
    /** Every rubric item met, with a quote from the answer. */
    const overturn: Fake = {
      regradeAnswer: ({ rubric, answer }) => ({
        items: rubric.map(({ id }) => ({
          rubricId: id,
          evidence: "e",
          quote: answer,
          met: true,
        })),
        feedback: "f",
      }),
    };

    test("a dispute that turns into a pass ends the detour it waited for", async () => {
      const { sessionId, core } = await openLesson();
      await failTwice(core.id, runTask, "My own proof.");
      const { latest } = (await reload(sessionId)).progress;
      const input = { attemptId: latest!.id, objection: null };
      const { run } = recorded(overturn);
      const after = await disputeAttempt(input, { db, run });
      expect(after).toMatchObject({ passed: true, help: null });
      expect(await statuses()).toEqual({ "Closed Set": "already_known" });
      // The learner solved the original, so no variant replaces it.
      expect((await reload(sessionId)).core.id).toBe(core.id);
    });

    test("a dispute can also pass the detour itself", async () => {
      const { core } = await openLesson();
      const detour = await openDetour(core.id);
      const { latest } = await submit(detour.core.id, "My proof.");
      const input = { attemptId: latest!.id, objection: null };
      await disputeAttempt(input, { db, run: recorded(overturn).run });
      expect(await statuses()).toEqual({ "Closed Set": "passed" });
    });
  });

  describe("the variant", () => {
    test("a failed one leaves the exercise usable and can be written again", async () => {
      const { sessionId, core } = await openLesson();
      const { progress, opened } = await failTwice(core.id);
      const { run } = recorded({
        writeExercises: down,
      });
      await generateLesson(opened!.lesson, { db });
      await writeVariant(opened!.variant, { db, run });
      const { detourId } = detourOf(progress.help);
      const lesson = await reload(detourOf(progress.help).sessionId);
      await submit(lesson.core.id, CLOSED_PROOF);

      const back = await reload(sessionId);
      expect(back.core.id).toBe(core.id);
      expect(back.progress.help).toEqual({
        kind: "variant",
        detourId,
        writing: false,
      });
      const jobs = await Promise.all([
        retryVariant(detourId, { db }),
        retryVariant(detourId, { db }),
      ]);
      expect(jobs.filter(Boolean)).toHaveLength(1);
      expect((await reload(sessionId)).progress.help).toMatchObject({
        writing: true,
      });
      await writeVariant(jobs.find(Boolean)!, { db });
      expect((await reload(sessionId)).core.variantOfId).toBe(core.id);
      expect(await retryVariant(detourId, { db })).toBeNull();
    });

    test("a stalled one can be taken over, and the old job saves nothing", async () => {
      const { sessionId, core } = await openLesson();
      const { opened, progress } = await failTwice(core.id);
      const { detourId } = detourOf(progress.help);
      const { startedAt } = opened!.variant;
      const late = () => new Date(startedAt.getTime() + STALL_MS + 1);
      expect(await retryVariant(detourId, { db })).toBeNull();
      await leaveDetour(detourId, { db });
      expect((await reload(sessionId, late)).progress.help).toMatchObject({
        kind: "variant",
        writing: false,
      });
      const job = await retryVariant(detourId, { db, now: late });
      await writeVariant(opened!.variant, { db });
      expect((await reload(sessionId, late)).core.id).toBe(core.id);
      await writeVariant(job!, { db, now: late });
      expect((await reload(sessionId, late)).core.variantOfId).toBe(core.id);
    });

    test("a rejected output restarts the clock, unless the job was replaced", async () => {
      const { core } = await openLesson();
      const { opened, progress } = await failTwice(core.id);
      const { detourId } = detourOf(progress.help);
      let time = opened!.variant.startedAt;
      const now = () => time;
      const allowed: (boolean | undefined)[] = [];
      const run = (async (task: TaskName, input: never, options) => {
        time = new Date(time.getTime() + STALL_MS - 1);
        allowed.push(await options?.beforeRetry?.());
        if (allowed.at(-1) === false) {
          throw new TaskStoppedError(task);
        }
        time = new Date(time.getTime() + STALL_MS - 1);
        expect(await retryVariant(detourId, { db, now })).toBeNull();
        return runTask(task, input);
      }) as typeof runTask;
      await writeVariant({ ...opened!.variant, startedAt: new Date(0) }, { db, run, now });
      expect(allowed).toEqual([false]);
      await writeVariant(opened!.variant, { db, run, now });
      expect(allowed).toEqual([false, true, true, true, true]);
      const rows = await db.select().from(exercises);
      expect(rows.filter(({ variantOfId }) => variantOfId)).toHaveLength(1);
    });

    test("a variant that is not the same exercise is written again, then the original stays", async () => {
      const { sessionId, core } = await openLesson();
      const { progress, opened } = await failTwice(core.id);
      const reject = {
        sameIdea: false,
        sameSteps: false,
        sameLength: false,
        newConcepts: ["graph inner product"],
        problem: "The variant asks for a new inner product and a new norm.",
      };
      const inputs: { task: TaskName; input: unknown }[] = [];
      const run = (async (task: TaskName, input: never, options) => {
        inputs.push({ task, input });
        if (task === "compareVariant") {
          return reject;
        }
        if (task === "writeExercises") {
          const request = input as TaskInput<"writeExercises">;
          // The saved writer has no replacement, so the second write repeats the first.
          return runTask(
            "writeExercises",
            { ...request, replace: [] },
            options,
          );
        }
        return runTask(task, input, options);
      }) as typeof runTask;
      await writeVariant(opened!.variant, { db, run });
      const of = (task: TaskName) =>
        inputs.filter((call) => call.task === task).map((call) => call.input);
      expect(of("compareVariant")).toHaveLength(2);
      expect(
        (of("writeExercises")[1] as TaskInput<"writeExercises">).replace[0]
          .problem,
      ).toBe(reject.problem);
      const compared = of("compareVariant")[0] as TaskInput<"compareVariant">;
      expect(compared.original.solution.length).toBeGreaterThan(0);
      expect(JSON.stringify(of("solveExercises"))).not.toContain(
        compared.variant.solution,
      );
      await leaveDetour(detourOf(progress.help).detourId, { db });
      const back = await reload(sessionId);
      expect(back.core.id).toBe(core.id);
      expect(back.progress.help).toMatchObject({
        kind: "variant",
        writing: false,
      });
    });

    test("the exercise can be tried again without it, which starts over", async () => {
      const { sessionId, core } = await openLesson();
      const { progress, opened } = await failTwice(core.id);
      await writeVariant(opened!.variant, {
        db,
        run: recorded({ writeExercises: down }).run,
      });
      await leaveDetour(detourOf(progress.help).detourId, { db });
      const again = await submit(core.id, "$z$");
      expect(again.help).toEqual({ kind: "needed" });
      const { progress: next } = await help(core.id, again.seen);
      expect(next.help?.kind).toBe("detour");
      expect((await reload(sessionId)).core.id).toBe(core.id);
    });
  });

  test("nothing that the browser gets on a detour has a key, a rubric or the evidence", async () => {
    const { conceptId, sessionId, core } = await openLesson();
    const responses: unknown[] = [];
    const see = async <T>(response: Promise<T>) => {
      const value = await response;
      responses.push(value);
      return value;
    };
    const { seen } = await see(submit(core.id, "$ $"));
    const help1 = await help(core.id, seen, runTask, ask("What does closed mean?"));
    responses.push(help1.progress);
    await prepareDetour(help1.opened!, { db });
    const inner = detourOf(help1.progress.help).sessionId;
    await see(loadLessonView(sessionId, { db }));
    await see(loadLessonView(inner, { db }));
    const { core: innerCore } = await reload(inner);
    const help2 = await help(innerCore.id, null, runTask, ask("it is closed"));
    responses.push(help2.progress);
    await see(loadLessonView(inner, { db }));
    await leaveDetour(detourOf(help1.progress.help).detourId, { db });
    await see(loadLessonView(sessionId, { db }));
    await see(listAddedExercises(db, conceptId));

    const sent = JSON.stringify(responses);
    expect(sent).not.toMatch(
      /answerKey|answer_key|rubric"|correctOption|numericValue|tolerance|evidence/,
    );
    const rows = await db.select().from(exercises);
    const stored = await db.select().from(attempts);
    for (const secret of [
      ...rows.flatMap(({ answerKey, rubric }) => [
        answerKey.solution,
        ...rubric.map(({ criterion }) => criterion),
      ]),
      ...stored.flatMap(({ diagnosis }) => diagnosis?.evidence ?? []),
    ]) {
      expect(sent).not.toContain(JSON.stringify(secret).slice(1, -1));
    }
  });

  test("Add exercises is not confused by variants", async () => {
    const { conceptId } = await openLesson("Absolute Value", "middle");
    await addExercises({ conceptId, level: "similar", focus: null }, { db });
    expect(await listAddedExercises(db, conceptId)).toHaveLength(3);
  });
});
