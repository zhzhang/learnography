import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { listAddedExercises } from "@/db/queries/exercises";
import { insertSeedTarget } from "@/db/queries/graph";
import { getMastery } from "@/db/queries/motivation";
import {
  claimLesson,
  finishLesson,
  getLesson,
  getLessonSession,
  type LessonJob,
  listCoreLessons,
  listLessonSummaries,
  refreshLessonStatus,
  touchLesson,
} from "@/db/queries/lessons";
import {
  attempts,
  concepts,
  exercises,
  learnerConcepts,
  learningSessions,
  lessons,
} from "@/db/schema";
import { LEARNER_ID, type Level } from "@/domain/constants";
import { lastStep, STALL_MS } from "@/domain/lesson";
import { runTask } from "@/llm/run";
import type { TaskName } from "@/llm/tasks";
import {
  addExercises,
  disputeAttempt,
  openHint,
  openSolution,
  submitAttempt,
} from "@/server/exercises";
import { loadLessonView } from "@/server/lesson-view";
import {
  finishSession,
  generateLesson,
  planConcept,
  prefetchNextLesson,
  saveStep,
  startNextLesson,
} from "@/server/lessons";
import { PROOF_CASES } from "../scripts/proof-cases";
import { server, useTestDb } from "./test-db";

const T0 = new Date("2026-12-31T20:00:00Z");
const later = (ms: number) => new Date(T0.getTime() + ms);
const CORE_ANSWER =
  "x = 8 or x = -2. Exactly two points have distance 5 from 3, so there is no other solution.";

/** `runTask` in fixture mode that counts its calls and can fail one task. */
function counted(failing?: TaskName) {
  const calls: TaskName[] = [];
  const run = ((task: TaskName, input: never) => {
    calls.push(task);
    if (task === failing) {
      throw new Error(`${task} is down`);
    }
    return runTask(task, input);
  }) as typeof runTask;
  return { run, calls };
}

describe.skipIf(!server)("lessons and grading, on Postgres", () => {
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

  async function addConcept(title: string, level: Level = "grad") {
    const { concept } = await insertSeedTarget(db, {
      learnerId: LEARNER_ID,
      seedText: title,
      proposal: { title, aliases: [], summary: "s", level, domain: "d" },
    });
    return concept.id;
  }

  /** A concept with its first lesson ready and open. */
  async function openLesson(title = "Hilbert Space", level: Level = "grad") {
    const conceptId = await addConcept(title, level);
    const started = await startNextLesson(conceptId, { db });
    await generateLesson(started!.job!, { db });
    const { sessionId } = started!;
    const view = (await loadLessonView(sessionId, { db }))!;
    const core = view.exercises.find(({ afterCard }) => afterCard === null)!;
    return { conceptId, sessionId, view, core };
  }

  const submit = (
    exerciseId: string,
    answer: string,
    run = runTask,
    revises: string | null = null,
  ) => submitAttempt({ exerciseId, answer, hintsUsed: 0, revises }, { db, run });
  const lessonOf = async (sessionId: string) =>
    (await getLessonSession(db, LEARNER_ID, sessionId))!;

  describe("generation", () => {
    test("parallel starts give one plan, one session and one job", async () => {
      const conceptId = await addConcept("Hilbert Space");
      const started = await Promise.all(
        Array.from({ length: 4 }, () => startNextLesson(conceptId, { db })),
      );
      expect(new Set(started.map((s) => s?.sessionId)).size).toBe(1);
      expect(started.filter((s) => s?.job)).toHaveLength(1);
      expect(await listCoreLessons(db, conceptId)).toHaveLength(2);
      const [state] = await db.select().from(learnerConcepts);
      expect(state.state).toBe("learning");
    });

    test("a concept is planned only once", async () => {
      const conceptId = await addConcept("Hilbert Space");
      const { run, calls } = counted();
      await planConcept(conceptId, { db, run });
      await planConcept(conceptId, { db, run });
      expect(calls).toEqual(["planLessons"]);
    });

    test("the cards are readable before the exercises exist", async () => {
      const conceptId = await addConcept("Hilbert Space");
      const { sessionId, job } = (await startNextLesson(conceptId, { db }))!;
      expect(await loadLessonView(sessionId, { db })).toMatchObject({
        status: "generating",
        cards: null,
      });

      let midway: Awaited<ReturnType<typeof loadLessonView>> = null;
      const run = (async (task: TaskName, input: never) => {
        if (task === "writeExercises") {
          midway = await loadLessonView(sessionId, { db });
        }
        return runTask(task, input);
      }) as typeof runTask;
      await generateLesson(job!, { db, run });

      expect(midway).toMatchObject({ status: "cards_ready", exercises: [] });
      expect(midway!.cards?.cards).toHaveLength(4);
      const view = await loadLessonView(sessionId, { db });
      expect(view?.status).toBe("ready");
      expect(view?.exercises.map(({ afterCard }) => afterCard)).toEqual([
        1,
        2,
        3,
        null,
      ]);
    });

    test("a stage without progress for too long fails, and a retry takes over", async () => {
      const conceptId = await addConcept("Hilbert Space");
      const now = () => T0;
      const { job } = (await startNextLesson(conceptId, { db, now }))!;
      const { id } = job!.lesson;

      expect(await refreshLessonStatus(db, id, later(STALL_MS))).toBe(
        "generating",
      );
      expect(await claimLesson(db, id, later(STALL_MS))).toBeNull();
      expect(await refreshLessonStatus(db, id, later(STALL_MS + 1))).toBe(
        "failed",
      );

      const retry = await claimLesson(db, id, later(STALL_MS + 2));
      expect(retry?.lesson.status).toBe("generating");
      // The first job wakes up. It must not save anything now.
      expect(await touchLesson(db, job!, later(STALL_MS + 3))).toBeNull();
      const { run, calls } = counted();
      await generateLesson(job!, { db, run });
      expect(calls).toEqual(["writeCards"]);
      expect((await getLesson(db, id))?.cards).toBeNull();
      const cards = { hook: "", cards: [], recap: "", nextPreview: null };
      expect(
        await finishLesson(db, job!, { ...cards, corrections: [] }, []),
      ).toBe(false);

      await generateLesson(retry!, { db });
      expect((await getLesson(db, id))?.status).toBe("ready");
    });

    test("every stage restarts the clock", async () => {
      const conceptId = await addConcept("Hilbert Space");
      let time = T0;
      const now = () => time;
      const { job } = (await startNextLesson(conceptId, { db, now }))!;
      const statuses: unknown[] = [];
      const run = (async (task: TaskName, input: never) => {
        // Together the calls take longer than the limit.
        time = new Date(time.getTime() + STALL_MS / 2);
        statuses.push(await refreshLessonStatus(db, job!.lesson.id, time));
        return runTask(task, input);
      }) as typeof runTask;
      await generateLesson(job!, { db, run, now });
      expect(statuses.length).toBeGreaterThan(2);
      expect(statuses).not.toContain("failed");
      expect((await getLesson(db, job!.lesson.id))?.status).toBe("ready");
    });

    test("the cards are checked while the exercises are written", async () => {
      const conceptId = await addConcept("Hilbert Space");
      const { job } = (await startNextLesson(conceptId, { db }))!;
      // Each of the two calls waits until the other one has started.
      const started = { verifyCards: Promise.withResolvers<void>(), writeExercises: Promise.withResolvers<void>() };
      const run = (async (task: TaskName, input: never) => {
        if (task === "verifyCards" || task === "writeExercises") {
          started[task].resolve();
          await Promise.all([
            started.verifyCards.promise,
            started.writeExercises.promise,
          ]);
        }
        return runTask(task, input);
      }) as typeof runTask;
      await generateLesson(job!, { db, run });
      expect((await getLesson(db, job!.lesson.id))?.status).toBe("ready");
    });

    test("a failed lesson stays failed while another call still runs", async () => {
      const conceptId = await addConcept("Hilbert Space");
      const { job } = (await startNextLesson(conceptId, { db }))!;
      const exercisesWritten = Promise.withResolvers<void>();
      const { run: counting, calls } = counted("verifyCards");
      const run = (async (task: TaskName, input: never) => {
        if (task === "writeExercises") {
          await exercisesWritten.promise;
        }
        return counting(task, input);
      }) as typeof runTask;
      await generateLesson(job!, { db, run });
      const status = async () => (await getLesson(db, job!.lesson.id))?.status;
      expect(await status()).toBe("failed");

      exercisesWritten.resolve();
      await Bun.sleep(50);
      expect(await status()).toBe("failed");
      expect(calls).not.toContain("solveExercises");
    });

    describe("a model call that is rejected", () => {
      const SLOW = 250_000;

      /**
       * Generates a lesson whose first solutions are unusable. Only that task
       * goes through the live path, with a fake model that takes 250 seconds.
       */
      async function generateWithSlowRetry(
        afterCall: (calls: number, job: LessonJob, now: Date) => Promise<void>,
      ) {
        const conceptId = await addConcept("Hilbert Space");
        let time = T0;
        const now = () => time;
        const { job } = (await startNextLesson(conceptId, { db, now }))!;
        let calls = 0;
        const run: typeof runTask = async (task, input, options) => {
          const output = await runTask(task, input);
          if (task !== "solveExercises") {
            return output;
          }
          const model = new MockLanguageModelV4({
            doGenerate: async () => {
              calls += 1;
              time = new Date(time.getTime() + SLOW);
              await afterCall(calls, job!, time);
              const text = calls === 1 ? "{}" : JSON.stringify(output);
              return {
                content: [{ type: "text", text }],
                finishReason: { unified: "stop", raw: undefined },
                usage: {
                  inputTokens: {
                    total: 1,
                    noCache: 1,
                    cacheRead: undefined,
                    cacheWrite: undefined,
                  },
                  outputTokens: { total: 1, text: 1, reasoning: undefined },
                },
                warnings: [],
              };
            },
          });
          process.env.LLM_MODE = "live";
          try {
            return await runTask(task, input, {
              ...options,
              model,
              logCall: async () => {},
            });
          } finally {
            process.env.LLM_MODE = "fixture";
          }
        };
        await generateLesson(job!, { db, run, now });
        return { id: job!.lesson.id, calls };
      }

      test("restarts the clock for the second call", async () => {
        const statuses: unknown[] = [];
        const { id, calls } = await generateWithSlowRetry(
          async (_calls, job, now) => {
            statuses.push(await refreshLessonStatus(db, job.lesson.id, now));
          },
        );
        // 500 seconds in total, which is more than the limit for one call.
        expect(2 * SLOW).toBeGreaterThan(STALL_MS);
        expect(calls).toBe(2);
        expect(statuses).toEqual(["cards_ready", "cards_ready"]);
        expect((await getLesson(db, id))?.status).toBe("ready");
      });

      test("is not called again when a retry has replaced the job", async () => {
        let replacement: LessonJob | null = null;
        const { id, calls } = await generateWithSlowRetry(
          async (_calls, job, now) => {
            const stalled = new Date(now.getTime() + STALL_MS);
            replacement = await claimLesson(db, job.lesson.id, stalled);
          },
        );
        expect(replacement).not.toBeNull();
        expect(calls).toBe(1);
        const lesson = await getLesson(db, id);
        expect(lesson?.status).toBe("cards_ready");
        expect(lesson?.generationStartedAt).toEqual(replacement!.startedAt);
        expect(await db.select().from(exercises)).toHaveLength(0);
      });

      test("a late second call cannot save after a retry", async () => {
        let replacement: LessonJob | null = null;
        const { id } = await generateWithSlowRetry(async (calls, job, now) => {
          if (calls === 2) {
            const stalled = new Date(now.getTime() + STALL_MS);
            replacement = await claimLesson(db, job.lesson.id, stalled);
          }
        });
        expect(replacement).not.toBeNull();
        expect((await getLesson(db, id))?.status).toBe("cards_ready");
        expect(await db.select().from(exercises)).toHaveLength(0);
        await generateLesson(replacement!, { db });
        expect((await getLesson(db, id))?.status).toBe("ready");
        expect(await db.select().from(exercises)).toHaveLength(4);
      });
    });

    test("a retry keeps the cards that were saved", async () => {
      const conceptId = await addConcept("Hilbert Space");
      const { job } = (await startNextLesson(conceptId, { db }))!;
      const { id } = job!.lesson;
      await generateLesson(job!, { db, run: counted("writeExercises").run });
      const failed = await getLesson(db, id);
      expect(failed?.status).toBe("failed");
      expect(failed?.cards?.cards).toHaveLength(4);

      const retry = await claimLesson(db, id, new Date());
      expect(retry?.lesson.status).toBe("cards_ready");
      const { run, calls } = counted();
      await generateLesson(retry!, { db, run });
      expect(calls).not.toContain("writeCards");
      expect((await getLesson(db, id))?.status).toBe("ready");
    });

    test("the next lesson is prefetched once, and a failed one is left alone", async () => {
      const { conceptId } = await openLesson();
      const [first, second] = await listCoreLessons(db, conceptId);
      const broken = counted("writeCards");
      await prefetchNextLesson(first, { db, run: broken.run });
      expect((await getLesson(db, second.id))?.status).toBe("failed");
      await prefetchNextLesson(first, { db, run: broken.run });
      expect(broken.calls).toEqual(["writeCards"]);

      await db
        .update(lessons)
        .set({ status: "planned" })
        .where(eq(lessons.id, second.id));
      const working = counted();
      await Promise.all([
        prefetchNextLesson(first, { db, run: working.run }),
        prefetchNextLesson(first, { db, run: working.run }),
      ]);
      expect(working.calls.filter((c) => c === "writeCards")).toHaveLength(1);
      expect((await getLesson(db, second.id))?.status).toBe("ready");
      // There is no third lesson.
      await prefetchNextLesson(second, { db, run: working.run });
    });
  });

  describe("sessions", () => {
    test("a lesson resumes at the saved step and completes once", async () => {
      const { conceptId, sessionId, core } = await openLesson();
      await saveStep(await lessonOf(sessionId), 5, { db });
      const again = await startNextLesson(conceptId, { db });
      expect(again).toEqual({ sessionId, job: null });
      expect((await loadLessonView(sessionId, { db }))?.currentStep).toBe(5);

      const session = await lessonOf(sessionId);
      expect(await finishSession(session, false, { db })).toBe(false);
      await submit(core.id, "$x$");
      // 1 a.m. in Los Angeles still belongs to the day before.
      const now = () => new Date("2027-01-01T09:00:00Z");
      await db.update(learningSessions).set({ localDate: "2026-12-01" });
      expect(await finishSession(session, true, { db, now })).toBe(true);
      const [row] = await db.select().from(learningSessions);
      expect(row.localDate).toBe("2026-12-31");
      expect(row.completedAt).toEqual(now());

      await saveStep(await lessonOf(sessionId), 0, { db });
      expect((await loadLessonView(sessionId, { db }))?.currentStep).toBe(5);

      const summaries = await listLessonSummaries(db, LEARNER_ID, conceptId);
      expect(summaries.map(({ completed }) => completed)).toEqual([true, false]);
      const next = await startNextLesson(conceptId, { db });
      expect(next?.sessionId).not.toBe(sessionId);
    });

    test("a step outside the lesson is rejected", async () => {
      const { sessionId, view } = await openLesson();
      const session = await lessonOf(sessionId);
      const last = lastStep(view.cards!.cards.length);
      await saveStep(session, last, { db });
      await expect(saveStep(session, last + 1, { db })).rejects.toThrow();
      await expect(saveStep(session, -1, { db })).rejects.toThrow();
    });
  });

  describe("grading", () => {
    test.each(PROOF_CASES)(
      "$name scores $score",
      async ({ answer, missed, score }) => {
        const { core } = await openLesson();
        const { run, calls } = counted();
        const { latest, passed } = await submit(core.id, answer, run);
        expect(latest?.score).toBe(score);
        expect(passed).toBe(score === 1);
        const lost = latest!.items.filter(({ met }) => !met);
        expect(lost.map(({ rubricId }) => rubricId)).toEqual(missed);
        const blank = score === 0;
        expect(calls).toEqual(blank ? [] : ["gradeAnswer"]);
        expect(latest!.items).toHaveLength(blank ? 0 : 3);
      },
    );

    test("code grades quick checks without a model", async () => {
      const { view } = await openLesson("Absolute Value", "middle");
      const { run, calls } = counted();
      const [number, choice] = view.exercises;
      expect((await submit(number.id, "8", run)).passed).toBe(false);
      expect((await submit(number.id, "9.0", run)).passed).toBe(true);
      expect((await submit(choice.id, "1", run)).passed).toBe(true);
      expect(calls).toEqual([]);
      await expect(submit(number.id, "nine", run)).rejects.toThrow(
        "Enter one number",
      );
    });

    test("nothing is saved when the grader fails", async () => {
      const { core } = await openLesson();
      const { run } = counted("gradeAnswer");
      await expect(submit(core.id, "$x$", run)).rejects.toThrow();
      expect(await db.select().from(attempts)).toHaveLength(0);
    });

    test("a dispute with a real quote changes the grade, once", async () => {
      const { core } = await openLesson();
      const answer = PROOF_CASES[1].answer.replace(
        "So every Cauchy",
        "$M$ contains the limit of each such sequence. So every Cauchy",
      );
      const first = await submit(core.id, answer);
      expect(first.latest).toMatchObject({ score: 0.6, dispute: "available" });

      const input = { attemptId: first.latest!.id, objection: "See line 3." };
      const second = await disputeAttempt(input, { db });
      expect(second.latest).toMatchObject({ score: 1, dispute: "changed" });
      expect(second.attempts).toBe(1);
      const [row] = await db.select().from(attempts);
      expect(row.feedback?.dispute?.originalScore).toBe(0.6);
      await expect(disputeAttempt(input, { db })).rejects.toThrow(
        "cannot be disputed",
      );
    });

    test("a dispute without evidence keeps the grade", async () => {
      const { core } = await openLesson();
      const { latest } = await submit(core.id, PROOF_CASES[1].answer);
      const input = { attemptId: latest!.id, objection: null };
      const after = await disputeAttempt(input, { db });
      expect(after.latest).toMatchObject({ score: 0.6, dispute: "kept" });
    });

    test("a blank answer cannot be disputed or open the solution", async () => {
      const { core } = await openLesson();
      await submit(core.id, "$ $");
      const { latest, canOpenSolution } = await submit(core.id, "// ?");
      expect(latest?.dispute).toBeNull();
      expect(canOpenSolution).toBe(false);
      await expect(openSolution(core.id, { db })).rejects.toThrow();
      await expect(
        disputeAttempt({ attemptId: latest!.id, objection: null }, { db }),
      ).rejects.toThrow();
    });

    test("the solution opens after two misses", async () => {
      const { core } = await openLesson();
      await submit(core.id, "$x$");
      await submit(core.id, "$y$");
      expect(await openSolution(core.id, { db })).toContain("closed");
    });

    test("a reopened answer is graded again and replaces the result", async () => {
      const { core } = await openLesson();
      const first = await submit(core.id, PROOF_CASES[1].answer);
      expect(first.latest).toMatchObject({ score: 0.6, passed: false });
      const edited = await submit(
        core.id,
        PROOF_CASES[0].answer,
        runTask,
        first.latest!.id,
      );
      expect(edited.latest).toMatchObject({
        score: 1,
        passed: true,
        answer: PROOF_CASES[0].answer,
      });
      expect(edited.attempts).toBe(2);
      expect(edited.passed).toBe(true);
      const rows = await db.select().from(attempts);
      expect(rows).toHaveLength(2);
      expect(rows[0].answerSource).toBe(PROOF_CASES[1].answer);
      expect(rows[1].feedback?.revises).toBe(first.latest!.id);
    });

    test("reopening a miss does not count as a second failed attempt", async () => {
      const { core } = await openLesson();
      const first = await submit(core.id, "$x$");
      const again = await submit(core.id, "$y$", runTask, first.latest!.id);
      expect(again.help).toBeNull();
      expect(again.attempts).toBe(2);
      const retry = await submit(core.id, "$z$");
      expect(retry.help).toEqual({ kind: "needed" });
    });

    test("a stale reopen is rejected, and multiple choice cannot reopen", async () => {
      const { view, core } = await openLesson("Absolute Value", "middle");
      const first = await submit(core.id, "A negative number.");
      await expect(
        submit(core.id, "Still wrong.", runTask, crypto.randomUUID()),
      ).rejects.toThrow("can no longer be edited");
      const choice = view.exercises.find(
        ({ kind }) => kind === "multiple_choice",
      )!;
      const picked = await submit(choice.id, "0");
      await expect(
        submit(choice.id, "1", runTask, picked.latest!.id),
      ).rejects.toThrow("cannot be reopened");
      expect(first.latest?.id).toBeString();
    });

    test("a finished lesson can still reopen an answer", async () => {
      const { sessionId, view, core } = await openLesson();
      for (const exercise of view.exercises) {
        await submit(
          exercise.id,
          exercise.afterCard === null ? "$x$" : exercise.kind === "numeric" ? "0" : "0",
        );
      }
      const session = await lessonOf(sessionId);
      expect(await finishSession(session, true, { db })).toBe(true);
      const before = (await loadLessonView(sessionId, { db }))!.progress[core.id];
      const edited = await submit(
        core.id,
        PROOF_CASES[0].answer,
        runTask,
        before.latest!.id,
      );
      expect(edited.latest?.passed).toBe(true);
      expect((await loadLessonView(sessionId, { db }))?.completed).toBe(true);
    });

    test("a later edit of a pass does not move the exercise into the last three", async () => {
      const { conceptId, core } = await openLesson("Absolute Value", "middle");
      const passedCore = await submit(core.id, CORE_ANSWER);
      expect(passedCore.passed).toBe(true);
      await addExercises({ conceptId, level: "similar", focus: null }, { db });
      const added = await listAddedExercises(db, conceptId);
      expect(added).toHaveLength(3);
      for (const exercise of added) {
        await submit(
          exercise.id,
          exercise.kind === "numeric"
            ? "0"
            : exercise.kind === "multiple_choice"
              ? "0"
              : "$x$",
        );
      }
      const before = await getMastery(db, LEARNER_ID, conceptId);
      await submit(
        core.id,
        `${CORE_ANSWER} Again.`,
        runTask,
        passedCore.latest!.id,
      );
      const after = await getMastery(db, LEARNER_ID, conceptId);
      expect(after.average).toBe(before.average);
      expect(after.exercises).toBe(before.exercises);
    });
  });

  test("Add exercises saves three that are not tied to a lesson", async () => {
    const { conceptId } = await openLesson("Absolute Value", "middle");
    const input = { conceptId, level: "harder" as const, focus: null };
    expect(await addExercises(input, { db })).toBe(3);
    const added = await listAddedExercises(db, conceptId);
    expect(added.map(({ difficulty }) => difficulty)).toEqual([4, 4, 4]);
  });

  test.each([
    ["Absolute Value", "middle"],
    ["Hilbert Space", "grad"],
  ] as const)(
    "nothing the browser gets about %s before grading has a key or a rubric",
    async (title, level) => {
      const { conceptId, sessionId, core } = await openLesson(title, level);
      await addExercises({ conceptId, level: "similar", focus: null }, { db });
      const rows = await db.select().from(exercises);

      const responses: unknown[] = [
        await listAddedExercises(db, conceptId),
        await loadLessonView(sessionId, { db }),
        // A blank answer and a wrong quick check are graded without a reveal.
        await submit(core.id, "$ $"),
        ...(await Promise.all(
          rows
            .filter(({ kind }) => kind === "numeric")
            .map(({ id }) => submit(id, "-999")),
        )),
        ...(await Promise.all(
          rows
            .filter(({ hints }) => hints.length > 0)
            .map(({ id }) => openHint({ exerciseId: id, index: 0 }, { db })),
        )),
        await loadLessonView(sessionId, { db }),
      ];
      const sent = JSON.stringify(responses);
      expect(sent).toContain(JSON.stringify(core.prompt).slice(1, -1));
      expect(sent).not.toMatch(
        /answerKey|answer_key|rubric"|correctOption|numericValue|tolerance/,
      );
      for (const { answerKey, rubric } of rows) {
        for (const secret of [
          answerKey.solution,
          ...rubric.map(({ criterion }) => criterion),
        ]) {
          expect(sent).not.toContain(JSON.stringify(secret).slice(1, -1));
        }
      }

      // The check above would notice: a graded answer does show its rubric.
      const graded = JSON.stringify(await submit(core.id, "$x$"));
      const { rubric } = rows.find(({ id }) => id === core.id)!;
      expect(graded).toContain(JSON.stringify(rubric[0].criterion).slice(1, -1));
    },
  );
});
