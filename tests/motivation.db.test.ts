import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { listAddedExercises } from "@/db/queries/exercises";
import { getConcept, insertSeedTarget } from "@/db/queries/graph";
import { getLessonSession } from "@/db/queries/lessons";
import {
  getMastery,
  getXpTotal,
  listReviewCards,
  saveReviewCard,
} from "@/db/queries/motivation";
import {
  concepts,
  exercises,
  learnerConcepts,
  learners,
  learningSessions,
  streakDays,
  xpEvents,
} from "@/db/schema";
import { LEARNER_ID, type Level } from "@/domain/constants";
import { coreStep } from "@/domain/lesson";
import type { XpReason } from "@/domain/xp";
import { addExercises, openSolution, submitAttempt } from "@/server/exercises";
import { loadHome } from "@/server/home";
import { loadLessonView } from "@/server/lesson-view";
import {
  finishSession,
  generateLesson,
  saveStep,
  startNextLesson,
} from "@/server/lessons";
import { loadReviewView, rateReview, startReview } from "@/server/reviews";
import { loadFinishedSession } from "@/server/session-summary";
import { getHelp, leaveDetour, prepareDetour } from "@/server/stuck";
import { server, useTestDb } from "./test-db";

// Noon in Los Angeles.
const T0 = new Date("2026-12-31T20:00:00Z");
const DAY = 24 * 3600 * 1000;
const at = (days: number, minutes = 0) => () =>
  new Date(T0.getTime() + days * DAY + minutes * 60_000);

const CORE_ANSWER =
  "x = 8 or x = -2. Exactly two points have distance 5 from 3, so there is no other solution.";
const CLOSED_PROOF =
  "Take a sequence in both sets, so in every one. Each set is closed, so it contains the limit.";
const LIMIT_PROOF =
  "Let $epsilon > 0$. Choose $N$ large. For all $n >= N$ the distance is less.";
const ORTHOGONAL_PROOF =
  "Take a sequence in the set that converges. Cauchy-Schwarz shows that the limit is orthogonal too.";
const HILBERT_VARIANT =
  "The inner product of H holds for M, so M is an inner product space. Let (x_n) be a Cauchy sequence in M. It is Cauchy in H. Since H is complete, it has a limit x in H. The map is continuous, so the limit is in M.";

describe.skipIf(!server)("motivation, on Postgres", () => {
  const getTestDb = useTestDb();
  let db: Db;
  let silenced: ReturnType<typeof spyOn>[];
  beforeAll(() => {
    db = getTestDb();
  });
  beforeEach(async () => {
    await db.delete(concepts);
    await db.delete(learningSessions);
    await db.delete(xpEvents);
    await db.delete(streakDays);
    await db.update(learners).set({ timezone: "America/Los_Angeles" });
    silenced = [
      spyOn(console, "error").mockImplementation(() => {}),
      spyOn(console, "warn").mockImplementation(() => {}),
    ];
  });
  afterEach(() => silenced.forEach((spy) => spy.mockRestore()));

  async function addConcept(title: string, level: Level) {
    const { concept } = await insertSeedTarget(db, {
      learnerId: LEARNER_ID,
      seedText: title,
      proposal: { title, aliases: [], summary: "s", level, domain: "d" },
    });
    return concept.id;
  }

  const view = async (sessionId: string) =>
    (await loadLessonView(sessionId, { db }))!;
  const coreOf = async (sessionId: string) =>
    (await view(sessionId)).exercises.find(({ afterCard }) => afterCard === null)!;

  async function openLesson(
    title = "Absolute Value",
    level: Level = "middle",
    now = at(0),
  ) {
    const conceptId = await addConcept(title, level);
    const { sessionId, job } = (await startNextLesson(conceptId, { db, now }))!;
    await generateLesson(job!, { db });
    return { conceptId, sessionId, core: await coreOf(sessionId) };
  }

  const submit = (
    exerciseId: string,
    answer: string,
    now = at(0),
    seen?: string | null,
  ) => submitAttempt({ exerciseId, answer, hintsUsed: 0, seen }, { db, now });
  const finish = async (sessionId: string, now = at(0)) =>
    finishSession(
      (await getLessonSession(db, LEARNER_ID, sessionId))!,
      true,
      { db, now },
    );
  const home = (now = at(0)) => loadHome({ db, now });

  /** How often each reason was awarded. */
  async function awards() {
    const counts: Partial<Record<XpReason, number>> = {};
    for (const { reason } of await db.select().from(xpEvents)) {
      counts[reason] = (counts[reason] ?? 0) + 1;
    }
    return counts;
  }
  const days = () =>
    db
      .select({ localDate: streakDays.localDate, kind: streakDays.kind })
      .from(streakDays)
      .orderBy(asc(streakDays.localDate));

  /** Opens a side quest of Hilbert Space that is ready to learn. */
  async function openSideQuest() {
    const outer = await openLesson("Hilbert Space", "grad");
    await submit(outer.core.id, "$x$");
    const { seen } = await submit(outer.core.id, "$y$");
    const { progress, opened } = await getHelp(
      { exerciseId: outer.core.id, seen, asked: null },
      { db },
    );
    await prepareDetour(opened!, { db });
    if (progress.help?.kind !== "detour") {
      throw new Error("Expected a detour");
    }
    const { detourId, sessionId } = progress.help;
    return {
      outer,
      detourId,
      sessionId: sessionId!,
      core: await coreOf(sessionId!),
    };
  }

  /** Adds practice exercises to Absolute Value and solves two of them. */
  async function practise(conceptId: string, now = at(0)) {
    await addExercises({ conceptId, level: "similar", focus: null }, { db });
    const numeric = (await listAddedExercises(db, conceptId)).filter(
      ({ kind }) => kind === "numeric",
    );
    for (const { id, prompt } of numeric) {
      await submit(id, prompt.includes("sum") ? "-4" : "7", now);
    }
  }

  /** Masters Absolute Value: one lesson and two practice exercises. */
  async function master(now = at(0)) {
    const lesson = await openLesson("Absolute Value", "middle", now);
    await submit(lesson.core.id, CORE_ANSWER, now);
    await finish(lesson.sessionId, now);
    await practise(lesson.conceptId, now);
    return lesson;
  }

  describe("credit", () => {
    test("two tabs that finish one lesson award it once", async () => {
      const { sessionId, core } = await openLesson();
      await submit(core.id, CORE_ANSWER);
      // Both tabs read the session before either of them completes it.
      const results = await Promise.all(
        Array.from({ length: 4 }, () => finish(sessionId)),
      );
      expect(results).toEqual([true, true, true, true]);
      await finish(sessionId, at(1));
      expect(await awards()).toEqual({ correct_answer: 1, lesson_completed: 1 });
      expect(await days()).toEqual([{ localDate: "2026-12-31", kind: "active" }]);
      expect(await getXpTotal(db, LEARNER_ID)).toBe(15);
    });

    test("one answer sent twice, or from two tabs, pays once", async () => {
      const { core } = await openLesson();
      await Promise.all([
        submit(core.id, "$x$", at(0), null),
        submit(core.id, "$x$", at(0), null),
      ]);
      expect(await awards()).toEqual({ serious_attempt: 1 });
      await Promise.all([
        submit(core.id, CORE_ANSWER),
        submit(core.id, CORE_ANSWER),
        submit(core.id, `${CORE_ANSWER} Done.`),
      ]);
      await submit(core.id, `${CORE_ANSWER} Again.`);
      await submit(core.id, "$z$");
      expect(await awards()).toEqual({ serious_attempt: 1, correct_answer: 1 });
    });

    test("a blank or a repeated wrong answer pays nothing", async () => {
      const { core } = await openLesson();
      await submit(core.id, "$ $");
      await submit(core.id, "$x$");
      await submit(core.id, " $x$ ");
      expect(await awards()).toEqual({ serious_attempt: 1 });
    });

    test("an unfinished lesson does not count for the day", async () => {
      const { sessionId } = await openLesson();
      const session = (await getLessonSession(db, LEARNER_ID, sessionId))!;
      expect(await finishSession(session, false, { db, now: at(0) })).toBe(false);
      expect(await days()).toEqual([]);
      expect(await awards()).toEqual({});
    });

    test("a passed side quest pays once and counts for the day", async () => {
      const { outer, core } = await openSideQuest();
      await Promise.all([
        submit(core.id, CLOSED_PROOF),
        submit(core.id, `${CLOSED_PROOF} Done.`),
      ]);
      await submit(core.id, `${CLOSED_PROOF} Again.`, at(1));
      expect(await awards()).toEqual({
        serious_attempt: 2,
        correct_answer: 1,
        detour_completed: 1,
      });
      expect(await days()).toHaveLength(1);
      expect((await home()).target).toMatchObject({
        href: `/learn/${outer.sessionId}`,
      });
    });

    test("a side quest that the learner leaves pays nothing", async () => {
      const { detourId } = await openSideQuest();
      await leaveDetour(detourId, { db });
      expect(await awards()).toEqual({ serious_attempt: 2 });
      expect(await days()).toEqual([]);
    });
  });

  describe("the streak", () => {
    /** Finishes a lesson of its own on a day. */
    async function active(day: number, title: string) {
      const { sessionId } = await openLesson(title, "middle", at(day));
      await finish(sessionId, at(day));
      return sessionId;
    }

    test("a session at 2:59 a.m. belongs to the day before", async () => {
      const { sessionId } = await openLesson();
      await finish(sessionId, () => new Date("2027-01-01T10:59:00Z"));
      expect(await days()).toEqual([{ localDate: "2026-12-31", kind: "active" }]);
      const [session] = await db.select().from(learningSessions);
      expect(session.localDate).toBe("2026-12-31");
    });

    test("the next session saves the freeze that covered a missed day", async () => {
      await db.insert(streakDays).values(
        [26, 27, 28, 29, 30].map((day) => ({
          learnerId: LEARNER_ID,
          localDate: `2026-12-${day}`,
          kind: "active" as const,
        })),
      );
      // Dec 31 was missed. Nothing is saved until the next session.
      expect((await home(at(1))).streak).toMatchObject({
        current: 5,
        freezes: 0,
        doneToday: false,
      });
      expect(await days()).toHaveLength(5);

      const sessionId = await active(1, "Absolute Value");
      expect((await days()).slice(5)).toEqual([
        { localDate: "2026-12-31", kind: "freeze" },
        { localDate: "2027-01-01", kind: "active" },
      ]);
      const done = await loadFinishedSession(sessionId, { db, now: at(1) });
      expect(done?.summary).toMatchObject({
        streak: { current: 6, doneToday: true },
        freezes: { used: 1, earned: false },
      });
    });

    test("a move to the west on the same day adds no second day", async () => {
      await db.update(learners).set({ timezone: "Asia/Tokyo" });
      await active(0, "Absolute Value");
      await db.update(learners).set({ timezone: "America/Los_Angeles" });
      await active(0, "Hilbert Space");
      expect(await days()).toEqual([{ localDate: "2027-01-01", kind: "active" }]);
      expect((await home()).streak).toMatchObject({
        current: 1,
        doneToday: true,
      });
    });
  });

  describe("mastery", () => {
    test("marks the concept and creates its first review card once", async () => {
      const { conceptId, sessionId } = await master();
      const concept = await getConcept(db, LEARNER_ID, conceptId);
      expect(concept?.state).toBe("mastered");
      const [{ card }] = await listReviewCards(db, LEARNER_ID);
      expect(card).toMatchObject({ reps: 1, lastReviewAt: T0 });
      expect(concept?.dueAt).toEqual(card.dueAt);
      expect(card.dueAt.getTime()).toBeGreaterThan(at(1)().getTime());

      // Later answers and a bad day change neither the state nor the card.
      const formula = (await listAddedExercises(db, conceptId)).find(
        ({ kind }) => kind === "formula",
      )!;
      await submit(formula.id, "$x$", at(2));
      expect((await getMastery(db, LEARNER_ID, conceptId)).mastered).toBe(false);
      expect((await listReviewCards(db, LEARNER_ID))[0].card).toEqual(card);
      expect(
        (await loadFinishedSession(sessionId, { db, now: at(2) }))?.lesson?.state,
      ).toBe("mastered");
    });

    test("finishing the lesson last also counts", async () => {
      const { conceptId, sessionId, core } = await openLesson();
      await submit(core.id, CORE_ANSWER);
      await practise(conceptId);
      expect(await listReviewCards(db, LEARNER_ID)).toEqual([]);
      await finish(sessionId);
      expect(await listReviewCards(db, LEARNER_ID)).toHaveLength(1);
    });

    test("an attempt marks the concept as learning", async () => {
      const { conceptId, core } = await openLesson();
      await submit(core.id, "$x$");
      expect((await getConcept(db, LEARNER_ID, conceptId))?.state).toBe(
        "learning",
      );
    });
  });

  describe("a review", () => {
    test("keeps the streak, moves the card and counts once", async () => {
      const { conceptId } = await master();
      await expect(startReview({ db, now: at(0) })).rejects.toThrow("nothing");

      const now = at(6);
      expect((await home(now)).review).toEqual({ due: 1, available: 1 });
      const ids = await Promise.all([
        startReview({ db, now }),
        startReview({ db, now }),
      ]);
      expect(new Set(ids).size).toBe(1);
      const sessionId = ids[0];
      const shown = (await loadReviewView(sessionId, { db, now }))!;
      expect(shown).toMatchObject({ done: 0, total: 1, completed: false });
      const { reps, exercise } = shown.item!;
      expect(exercise).not.toBeNull();
      expect(await openSolution(exercise!.id, { db })).toBeString();

      const rating = { sessionId, conceptId, reps, grade: "good" as const };
      const before = await awards();
      const results = await Promise.all([
        rateReview(rating, { db, now }),
        rateReview(rating, { db, now }),
      ]);
      expect(results).toEqual([true, true]);
      const [{ card }] = await listReviewCards(db, LEARNER_ID);
      expect(card.reps).toBe(2);
      expect(card.dueAt.getTime()).toBeGreaterThan(at(7)().getTime());
      expect((await days()).map(({ localDate }) => localDate)).toEqual([
        "2026-12-31",
        "2027-01-06",
      ]);
      expect(await awards()).toEqual(before);
      expect(
        (await loadFinishedSession(sessionId, { db, now }))?.summary,
      ).toMatchObject({ xp: [], streak: { current: 1, doneToday: true } });
    });

    test("a rating from an old tab changes nothing", async () => {
      const { conceptId } = await master();
      const other = await addConcept("Distance", "middle");
      const [{ card }] = await listReviewCards(db, LEARNER_ID);
      await db
        .insert(learnerConcepts)
        .values({ learnerId: LEARNER_ID, conceptId: other, state: "mastered" })
        .onConflictDoUpdate({
          target: [learnerConcepts.learnerId, learnerConcepts.conceptId],
          set: { state: "mastered" },
        });
      await db.transaction((tx) => saveReviewCard(tx, LEARNER_ID, other, card));

      const now = at(6);
      const sessionId = await startReview({ db, now });
      const rating = { sessionId, conceptId, reps: 1, grade: "good" as const };
      expect(await rateReview(rating, { db, now })).toBe(false);
      expect(await rateReview(rating, { db, now })).toBe(false);
      const next = (await loadReviewView(sessionId, { db, now }))!;
      expect(next).toMatchObject({ done: 1, total: 2 });
      // Without a short exercise, the question is about the concept itself.
      expect(next.item).toMatchObject({ conceptId: other, exercise: null });
      expect(await days()).toHaveLength(1);
      // The review is what the learner left, so Continue opens it.
      expect((await home(now)).target).toEqual({ kind: "review" });
      expect(
        await rateReview({ ...rating, conceptId: other }, { db, now }),
      ).toBe(true);
      expect(await days()).toHaveLength(2);
    });
  });

  describe("Continue", () => {
    test("goes from a new goal to its lesson, its practice and its review", async () => {
      expect((await home()).target).toBeNull();
      const conceptId = await addConcept("Absolute Value", "middle");
      expect((await home()).target).toMatchObject({
        kind: "start",
        conceptId,
        planned: false,
      });
      const lesson = (await startNextLesson(conceptId, { db, now: at(0) }))!;
      expect((await home()).target).toMatchObject({
        kind: "lesson",
        place: "The lesson is being written",
      });
      await generateLesson(lesson.job!, { db });
      await submit((await coreOf(lesson.sessionId)).id, CORE_ANSWER);
      await finish(lesson.sessionId);
      expect((await home()).target).toMatchObject({
        kind: "practice",
        href: `/concepts/${conceptId}#practice`,
      });
      await practise(conceptId);
      expect((await home()).target).toBeNull();
      expect((await home(at(6))).target).toEqual({ kind: "review" });
    });

    test("resumes the exact step of the lesson that was left last", async () => {
      const first = await openLesson("Absolute Value", "middle", at(0));
      const second = await openLesson("Hilbert Space", "grad", at(0, 5));
      const leave = async (id: string, step: number, minutes: number) =>
        saveStep((await getLessonSession(db, LEARNER_ID, id))!, step, {
          db,
          now: at(0, minutes),
        });
      await leave(first.sessionId, 1, 10);
      expect((await home()).target).toMatchObject({
        href: `/learn/${first.sessionId}`,
        place: "Card 1 of 4",
      });
      expect((await view(first.sessionId)).currentStep).toBe(1);
      await leave(second.sessionId, coreStep(4), 20);
      expect((await home()).target).toMatchObject({
        href: `/learn/${second.sessionId}`,
        place: "At the core exercise",
      });
    });

    /** A Hilbert Space practice exercise, as "Add exercises" would leave it. */
    async function openPractice() {
      const outer = await openLesson("Hilbert Space", "grad");
      const [core] = await db
        .update(exercises)
        .set({ lessonId: null, source: "added" })
        .where(eq(exercises.id, outer.core.id))
        .returning();
      return { conceptId: outer.conceptId, exercise: core };
    }

    async function sideQuestOf(exerciseId: string, now = at(0, 1)) {
      await submit(exerciseId, "$x$", now);
      const { seen } = await submit(exerciseId, "$y$", now);
      const { progress, opened } = await getHelp(
        { exerciseId, seen, asked: null },
        { db, now },
      );
      await prepareDetour(opened!, { db, now });
      if (progress.help?.kind !== "detour" || !progress.help.sessionId) {
        throw new Error("Expected a detour");
      }
      return {
        detourId: progress.help.detourId,
        sessionId: progress.help.sessionId,
        core: await coreOf(progress.help.sessionId),
      };
    }

    const variantOf = async (conceptId: string, exerciseId: string) =>
      (await listAddedExercises(db, conceptId)).find(
        ({ variantOfId }) => variantOfId === exerciseId,
      );

    test("returns to the variant of a practice exercise after its side quest", async () => {
      const { conceptId, exercise } = await openPractice();
      const quest = await sideQuestOf(exercise.id);
      expect((await home()).target).toMatchObject({
        href: `/learn/${quest.sessionId}`,
        isSideQuest: true,
      });
      await submit(quest.core.id, CLOSED_PROOF, at(0, 2));
      const variant = await variantOf(conceptId, exercise.id);
      expect(variant).toBeDefined();
      // The same target after a reload, which is all that closing the tab loses.
      const target = {
        kind: "practice",
        href: `/concepts/${conceptId}#exercise-${variant!.id}`,
        returning: true,
      };
      expect((await home(at(0, 3))).target).toMatchObject(target);
      expect((await home(at(0, 3))).target).toMatchObject(target);
      await submit(variant!.id, HILBERT_VARIANT, at(0, 4));
      expect((await home()).target).not.toMatchObject({ returning: true });
    });

    test("returns to the practice variant after nested side quests", async () => {
      const { conceptId, exercise } = await openPractice();
      const outer = await sideQuestOf(exercise.id);
      const inner = await sideQuestOf(outer.core.id);
      expect((await home()).target).toMatchObject({
        href: `/learn/${inner.sessionId}`,
        isSideQuest: true,
      });
      await submit(inner.core.id, LIMIT_PROOF, at(0, 2));
      expect((await home(at(0, 3))).target).toMatchObject({
        href: `/learn/${outer.sessionId}`,
        isSideQuest: true,
      });
      const waiting = await coreOf(outer.sessionId);
      await submit(waiting.id, CLOSED_PROOF, at(0, 4));
      const variant = await variantOf(conceptId, exercise.id);
      expect((await home(at(0, 5))).target).toMatchObject({
        href: `/concepts/${conceptId}#exercise-${variant!.id}`,
        returning: true,
      });
    });

    test("returns to the practice variant after I already know this", async () => {
      const { conceptId, exercise } = await openPractice();
      const quest = await sideQuestOf(exercise.id);
      await leaveDetour(quest.detourId, { db, now: at(0, 2) });
      expect((await view(quest.sessionId)).completed).toBe(false);
      const variant = await variantOf(conceptId, exercise.id);
      expect(variant).toBeDefined();
      expect((await home()).target).toMatchObject({
        href: `/concepts/${conceptId}#exercise-${variant!.id}`,
        returning: true,
      });
    });

    test("returns to the variant of an exercise from Add exercises", async () => {
      const conceptId = await addConcept("Hilbert Space", "grad");
      await addExercises({ conceptId, level: "similar", focus: null }, { db });
      const proof = (await listAddedExercises(db, conceptId)).find(
        ({ kind }) => kind === "proof",
      )!;
      const quest = await sideQuestOf(proof.id);
      await submit(quest.core.id, CLOSED_PROOF);
      const variant = await variantOf(conceptId, proof.id);
      expect(variant?.prompt).toContain("Prove that $M$ is closed");
      expect((await home()).target).toMatchObject({
        href: `/concepts/${conceptId}#exercise-${variant!.id}`,
        returning: true,
      });
      await submit(variant!.id, ORTHOGONAL_PROOF);
      expect((await home()).target).not.toMatchObject({ returning: true });
    });

    test("opens the side quest while it is active, and skips it when it is over", async () => {
      const quest = await openSideQuest();
      expect((await home()).target).toMatchObject({
        href: `/learn/${quest.sessionId}`,
        isSideQuest: true,
      });
      await leaveDetour(quest.detourId, { db });
      // "I already know this" leaves the session open.
      expect((await view(quest.sessionId)).completed).toBe(false);
      expect((await home()).target).toMatchObject({
        href: `/learn/${quest.outer.sessionId}`,
        isSideQuest: false,
      });
    });
  });

  test("nothing that the new screens get has a key or a rubric", async () => {
    const { conceptId, sessionId } = await master();
    const now = at(6);
    const review = await startReview({ db, now });
    const other = await openLesson("Hilbert Space", "grad");
    const sent = JSON.stringify([
      await home(now),
      await loadReviewView(review, { db, now }),
      await loadFinishedSession(sessionId, { db, now }),
      await loadLessonView(other.sessionId, { db }),
    ]);
    expect(sent).not.toMatch(
      /answerKey|answer_key|rubric|correctOption|numericValue|tolerance/,
    );
    for (const { answerKey } of await db
      .select()
      .from(exercises)
      .where(eq(exercises.conceptId, conceptId))) {
      expect(sent).not.toContain(
        JSON.stringify(answerKey.solution).slice(1, -1),
      );
    }
  });
});
