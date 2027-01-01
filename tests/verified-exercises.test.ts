import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { StoredCards } from "@/domain/lesson";
import type { runTask } from "@/llm/run";
import type { TaskInput, TaskName, TaskOutput } from "@/llm/tasks";
import type { Exercise } from "@/llm/tasks/write-exercises";
import { writeVerifiedExercises } from "@/server/verified-exercises";

const exercise = (key: string, patch: Partial<Exercise> = {}): Exercise => ({
  key,
  kind: "numeric",
  afterCard: 0,
  prompt: `prompt ${key}`,
  options: null,
  difficulty: 2,
  hints: [],
  answerKey: {
    solution: `SECRET ${key}`,
    correctOption: null,
    numericValue: 5,
    tolerance: null,
  },
  rubric: [],
  ...patch,
});
const core = exercise("core", {
  kind: "proof",
  afterCard: null,
  answerKey: {
    solution: "SECRET core",
    correctOption: null,
    numericValue: null,
    tolerance: null,
  },
  rubric: [{ id: "r1", criterion: "SECRET criterion", points: 1 }],
});

type Solution = TaskOutput<"verifyLesson">["solutions"][number];
const solution = (key: string, patch: Partial<Solution> = {}): Solution => ({
  key,
  solution: `independent ${key}`,
  correctOption: null,
  numericValue: 5,
  problem: null,
  weakness: null,
  ...patch,
});

const cards: StoredCards = {
  hook: "h",
  cards: [{ title: "A", body: "a" }],
  recap: "r",
  nextPreview: null,
  corrections: [],
};
const request = {
  concept: { title: "t", summary: "s", level: "grad" as const },
  objective: "o",
  cards,
  quickChecks: 1,
  core: 1,
  practice: 0,
  difficulty: null,
  focus: null,
  variantOf: null,
  avoid: [],
};

type Call = { [N in TaskName]: { task: N; input: TaskInput<N> } }[TaskName];

/** A `runTask` that returns the next scripted output of each task. */
function script(outputs: { [N in TaskName]?: TaskOutput<N>[] }) {
  const calls: Call[] = [];
  const run = (async (task: TaskName, input: never) => {
    calls.push({ task, input } as Call);
    const output = outputs[task]?.shift();
    if (!output) {
      throw new Error(`Unexpected call to ${task}.`);
    }
    return output;
  }) as unknown as typeof runTask;
  const inputs = <N extends TaskName>(task: N) =>
    calls
      .filter((call) => call.task === task)
      .map(({ input }) => input as TaskInput<N>);
  return { run, calls, inputs };
}

const checklist = { terms: [], claims: [] };
const verdict = (...solutions: Solution[]) => ({
  checklist,
  cardErrors: [],
  solutions,
});
const written = (...exercises: Exercise[]) => ({ designs: [], exercises });
const grade = (met: boolean) => ({
  items: [{ rubricId: "r1", met, evidence: "why" }],
  feedback: "f",
});

describe("writeVerifiedExercises", () => {
  let warn: ReturnType<typeof spyOn>;
  beforeEach(() => {
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  test("keeps the exercises that the verifier solves the same way", async () => {
    const { run, inputs } = script({
      writeExercises: [written(exercise("q1"), core)],
      verifyLesson: [verdict(solution("q1"), solution("core"))],
      gradeAnswer: [grade(true)],
    });
    const result = await writeVerifiedExercises(request, run);
    expect(result?.exercises.map(({ key }) => key)).toEqual(["q1", "core"]);
    expect(result?.dropped).toEqual([]);
    // The verifier's own proof is graded against the key and the rubric.
    expect(inputs("gradeAnswer")[0]).toMatchObject({
      answer: "independent core",
      solution: "SECRET core",
    });
  });

  test("never shows the answer key or the rubric to the verifier", async () => {
    const { run, inputs } = script({
      writeExercises: [written(exercise("q1"), core)],
      verifyLesson: [verdict(solution("q1"), solution("core"))],
      gradeAnswer: [grade(true)],
    });
    await writeVerifiedExercises(request, run);
    const seen = JSON.stringify(inputs("verifyLesson"));
    expect(seen).toContain("prompt core");
    expect(seen).not.toMatch(/SECRET|answerKey|rubric/);
  });

  test("rewrites only the exercise with a different answer", async () => {
    const { run, inputs } = script({
      writeExercises: [
        written(exercise("q1"), core),
        written(exercise("q1", { prompt: "better" })),
      ],
      verifyLesson: [
        verdict(solution("q1", { numericValue: 7 }), solution("core")),
        verdict(solution("q1")),
      ],
      gradeAnswer: [grade(true)],
    });
    const result = await writeVerifiedExercises(request, run);
    expect(result?.exercises.map(({ prompt }) => prompt)).toEqual([
      "prompt core",
      "better",
    ]);
    expect(inputs("writeExercises")[1].replace).toEqual([
      expect.objectContaining({
        key: "q1",
        problem: expect.stringContaining("independent q1"),
      }),
    ]);
  });

  test("drops an exercise that fails twice", async () => {
    const wrong = solution("q1", { numericValue: 7 });
    const { run, inputs } = script({
      writeExercises: [written(exercise("q1"), core), written(exercise("q1"))],
      verifyLesson: [verdict(wrong, solution("core")), verdict(wrong)],
      gradeAnswer: [grade(true)],
    });
    const result = await writeVerifiedExercises(request, run);
    expect(result?.exercises.map(({ key }) => key)).toEqual(["core"]);
    expect(result?.dropped.map(({ key }) => key)).toEqual(["q1"]);
    expect(inputs("writeExercises")).toHaveLength(2);
  });

  test("rewrites a weak exercise once and keeps the new one", async () => {
    const weak = solution("q1", { weakness: "needs an integral" });
    const { run, inputs } = script({
      writeExercises: [
        written(exercise("q1")),
        written(exercise("q1", { prompt: "second" })),
      ],
      verifyLesson: [verdict(weak), verdict(weak)],
    });
    const result = await writeVerifiedExercises(request, run);
    expect(inputs("writeExercises")[1].replace[0].problem).toBe(
      "needs an integral",
    );
    // Weak twice is still correct, so the lesson does not lose it.
    expect(result?.exercises.map(({ prompt }) => prompt)).toEqual(["second"]);
    expect(result?.dropped).toEqual([]);
  });

  test("a weak exercise stays when its replacement is wrong", async () => {
    const { run } = script({
      writeExercises: [
        written(exercise("q1")),
        written(exercise("q1", { prompt: "second" })),
      ],
      verifyLesson: [
        verdict(solution("q1", { weakness: "repeats card 1" })),
        verdict(solution("q1", { numericValue: 7 })),
      ],
    });
    const result = await writeVerifiedExercises(request, run);
    expect(result?.exercises.map(({ prompt }) => prompt)).toEqual([
      "prompt q1",
    ]);
    expect(result?.dropped).toEqual([]);
  });

  test("leaves room for the preview in the word limit", async () => {
    const { run, inputs } = script({
      writeExercises: [written(exercise("q1"))],
      verifyLesson: [verdict(solution("q1"))],
    });
    const nextPreview = "Next, you meet $x^2$ again.";
    await writeVerifiedExercises(
      { ...request, cards: { ...cards, nextPreview } },
      run,
    );
    expect(inputs("verifyLesson")[0].maxWords).toBe(695);
  });

  test("rejects an open exercise when the verifier's solution loses points", async () => {
    const { run, inputs } = script({
      writeExercises: [written(core), written(core)],
      verifyLesson: [verdict(solution("core")), verdict(solution("core"))],
      gradeAnswer: [grade(false), grade(true)],
    });
    const result = await writeVerifiedExercises(request, run);
    expect(result?.exercises).toHaveLength(1);
    expect(inputs("writeExercises")[1].replace[0].problem).toContain(
      '"r1" (why)',
    );
  });

  test("compares multiple choice by index, and a reported problem rejects", async () => {
    const choice = exercise("q1", {
      kind: "multiple_choice",
      options: ["a", "b"],
      answerKey: {
        solution: "s",
        correctOption: 1,
        numericValue: null,
        tolerance: null,
      },
    });
    const outcome = async (patch: Partial<Solution>) => {
      const { run } = script({
        writeExercises: [written(choice), written(choice)],
        verifyLesson: [
          verdict(solution("q1", patch)),
          verdict(solution("q1", patch)),
        ],
      });
      return (await writeVerifiedExercises(request, run))?.exercises.length;
    };
    expect(await outcome({ correctOption: 1 })).toBe(1);
    expect(await outcome({ correctOption: 0 })).toBe(0);
    expect(await outcome({ correctOption: 1, problem: "ambiguous" })).toBe(0);
  });

  test("applies the verifier's corrections to the cards", async () => {
    const { run } = script({
      writeExercises: [written(exercise("q1"))],
      verifyLesson: [
        {
          checklist,
          cardErrors: [
            { card: 1, problem: "wrong sign", replacement: "fixed" },
          ],
          solutions: [solution("q1")],
        },
      ],
    });
    const result = await writeVerifiedExercises(request, run);
    expect(result?.cards?.cards[0]).toEqual({ title: "A", body: "fixed" });
    expect(result?.cards?.corrections).toEqual([
      { section: 1, problem: "wrong sign" },
    ]);
  });

  test("stops before the next paid call when the job was replaced", async () => {
    const { run, calls } = script({
      writeExercises: [written(exercise("q1"))],
    });
    expect(
      await writeVerifiedExercises(request, run, async () => false),
    ).toBeNull();
    expect(calls).toHaveLength(1);
  });
});
