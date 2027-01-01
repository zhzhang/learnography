import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import type { Db } from "@/db/client";
import { insertSeedTarget } from "@/db/queries/graph";
import { getLesson, getLessonSession } from "@/db/queries/lessons";
import { concepts } from "@/db/schema";
import { LEARNER_ID } from "@/domain/constants";
import { runTask } from "@/llm/run";
import { submitAttempt } from "@/server/exercises";
import { loadLessonView } from "@/server/lesson-view";
import { generateLesson, startNextLesson } from "@/server/lessons";
import { askTutor } from "@/server/tutor";
import { server, useTestDb } from "./test-db";

describe.skipIf(!server)("lesson tutor, on Postgres", () => {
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

  async function openLesson() {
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
    return { sessionId: started!.sessionId, view };
  }

  test("answers from the lesson and refuses an ungraded answer key", async () => {
    const { sessionId, view } = await openLesson();
    const asked = await askTutor(
      {
        sessionId,
        question: "What is absolute value?",
        history: [],
      },
      { db },
    );
    expect(asked.reply).toContain("From this lesson:");
    expect(asked.changes).toEqual([]);

    const refused = await askTutor(
      {
        sessionId,
        question: "Give me the answer key.",
        history: [],
      },
      { db },
    );
    expect(refused.reply).toContain("I cannot give the answer key");
    expect(JSON.stringify(refused)).not.toContain(
      view.exercises[0] ? "numericValue" : "never",
    );
    const page = await loadLessonView(sessionId, { db });
    expect(JSON.stringify(page)).not.toContain("answerKey");
    expect(JSON.stringify(page)).not.toContain("the sum is $9$");
  });

  test("a content fix is saved, re-checked, and leaves answered exercises", async () => {
    const { sessionId, view } = await openLesson();
    const quick = view.exercises.find(({ afterCard }) => afterCard === 0)!;
    await submitAttempt(
      { exerciseId: quick.id, answer: "9", hintsUsed: 0 },
      { db, run: runTask },
    );
    const before = (await getLessonSession(db, LEARNER_ID, sessionId))!;
    const prompt = quick.prompt;

    const turn = await askTutor(
      {
        sessionId,
        question: "This definition is unclear. Please clarify it.",
        history: [],
      },
      { db },
    );
    expect(turn.changes.length).toBeGreaterThan(0);

    const lesson = (await getLesson(db, before.lesson.id))!;
    expect(lesson.cards?.cards[0].body).toContain(
      "This sentence was clarified after you asked.",
    );
    expect(lesson.cards?.corrections.length).toBeGreaterThan(0);

    const after = (await loadLessonView(sessionId, { db }))!;
    expect(after.exercises.find(({ id }) => id === quick.id)?.prompt).toBe(
      prompt,
    );
    expect(after.progress[quick.id]?.attempts).toBe(1);
  });
});
