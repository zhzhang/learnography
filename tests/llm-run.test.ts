import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { MockLanguageModelV4 } from "ai/test";
import type { LlmCallRecord } from "@/db/queries/llm-calls";
import { quickCheckCount } from "@/domain/lesson";
import { MissingFixtureError } from "@/llm/fixtures";
import expandGraphCases from "@/llm/fixtures/expand-graph.json";
import saved from "@/llm/fixtures/lessons.json";
import resolveSeedCases from "@/llm/fixtures/resolve-seed.json";
import reteachCases from "@/llm/fixtures/reteach.json";
import {
  LlmOutputError,
  type LlmResponse,
  runTask,
  TaskStoppedError,
} from "@/llm/run";
import { validateOutput } from "@/llm/validate";
import type { Exercise } from "@/llm/tasks/write-exercises";

const originalMode = process.env.LLM_MODE;
beforeEach(() => {
  process.env.LLM_MODE = "live";
});
afterEach(() => {
  if (originalMode === undefined) {
    delete process.env.LLM_MODE;
  } else {
    process.env.LLM_MODE = originalMode;
  }
});

type Saved = Exercise & { variant?: Exercise };
type Reply = { text: string; finish?: "stop" | "length" | "error" } | Error;

/** A model that gives each reply in turn, plus a record of what was logged. */
function setup(...replies: Reply[]) {
  const logged: LlmCallRecord[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      const reply = replies.shift();
      if (!reply) {
        throw new Error("The model was called too often.");
      }
      if (reply instanceof Error) {
        throw reply;
      }
      return {
        content: [{ type: "text", text: reply.text }],
        finishReason: { unified: reply.finish ?? "stop", raw: undefined },
        usage: {
          inputTokens: {
            total: 10,
            noCache: 10,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: 20, text: 20, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
  const logCall = async (record: LlmCallRecord) => {
    logged.push(record);
  };
  return { model, logged, overrides: { model, logCall } };
}

const GOOD = JSON.stringify({ product: 42, formula: "$\\frac{1}{2}$" });
const WRONG_TYPE = JSON.stringify({ product: "42", formula: "$x$" });
// A single backslash in JSON: \f becomes a form feed.
const CORRUPTED = '{"product": 42, "formula": "$\\frac{1}{2}$"}';

describe("runTask, live", () => {
  test("returns valid output and logs the call", async () => {
    const { overrides, logged } = setup({ text: GOOD });
    expect(await runTask("checkFast", {}, overrides)).toEqual({
      product: 42,
      formula: "$\\frac{1}{2}$",
    });
    expect(logged).toEqual([
      expect.objectContaining({
        task: "checkFast",
        inputTokens: 10,
        outputTokens: 20,
        error: null,
      }),
    ]);
  });

  test.each([
    ["a schema error", WRONG_TYPE, "product"],
    ["corrupted LaTeX", CORRUPTED, "control character"],
    ["a failed task check", GOOD.replace("42", "41"), "must be 42"],
    ["invalid JSON", "Sorry, here it is:", "not valid JSON"],
  ])("retries once after %s, with the error", async (_name, text, message) => {
    const { model, overrides, logged } = setup({ text }, { text: GOOD });
    const output = await runTask("checkFast", {}, overrides);

    expect(output.product).toBe(42);
    expect(logged.map((record) => record.error)).toEqual([
      expect.stringContaining(message),
      null,
    ]);
    const retry = model.doGenerateCalls[1].prompt;
    expect(retry.map((entry) => entry.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(JSON.stringify(retry.at(-1))).toContain(message);
  });

  test("gives up after the second invalid response", async () => {
    const { overrides, logged } = setup(
      { text: WRONG_TYPE },
      { text: WRONG_TYPE },
    );
    const error = await runTask("checkFast", {}, overrides).catch((e) => e);
    expect(error).toBeInstanceOf(LlmOutputError);
    expect(logged).toHaveLength(2);
  });

  test("asks before the second call, and only then", async () => {
    const first = setup({ text: GOOD });
    const beforeRetry = mock(async () => true);
    await runTask("checkFast", {}, { ...first.overrides, beforeRetry });
    expect(beforeRetry).not.toHaveBeenCalled();

    const second = setup({ text: WRONG_TYPE }, { text: GOOD });
    await runTask("checkFast", {}, { ...second.overrides, beforeRetry });
    expect(beforeRetry).toHaveBeenCalledTimes(1);
  });

  test("does not pay for a second call that the caller stops", async () => {
    const { overrides, model } = setup({ text: WRONG_TYPE }, { text: GOOD });
    const error = await runTask(
      "checkFast",
      {},
      { ...overrides, beforeRetry: async () => false },
    ).catch((e) => e);
    expect(error).toBeInstanceOf(TaskStoppedError);
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  test("limits how much the verifier thinks, and only the verifier", async () => {
    const verifier = setup({ text: GOOD });
    await runTask("checkVerifier", {}, verifier.overrides);
    expect(verifier.model.doGenerateCalls[0].reasoning).toBe("medium");
    const teacher = setup({ text: GOOD });
    await runTask("checkTeacher", {}, teacher.overrides);
    expect(teacher.model.doGenerateCalls[0].reasoning).toBeUndefined();
  });

  test("hands every response to the caller, also a rejected one", async () => {
    const { overrides } = setup({ text: WRONG_TYPE }, { text: GOOD });
    const responses: LlmResponse[] = [];
    await runTask(
      "checkFast",
      {},
      { ...overrides, onResponse: (response) => responses.push(response) },
    );
    expect(responses).toEqual([
      { task: "checkFast", text: WRONG_TYPE, issues: [expect.any(String)] },
      { task: "checkFast", text: GOOD, issues: [] },
    ]);
  });

  test("protects quoted Typst before it checks the formulas", async () => {
    const answer = "So $x in H$ and $#h(1em) y$.";
    const { overrides, logged } = setup({
      text: JSON.stringify({
        items: [
          { rubricId: "r1", evidence: `You wrote: ${answer}`, met: true },
        ],
        feedback: "Good: $x \\in H$.",
      }),
    });
    const grade = await runTask(
      "gradeAnswer",
      {
        exercise: { key: "k", kind: "proof", prompt: "p", options: null },
        solution: "s",
        rubric: [{ id: "r1", criterion: "c", points: 1 }],
        answer,
      },
      overrides,
    );
    expect(grade.items[0].evidence).toBe(
      "You wrote: So `$x in H$` and `$#h(1em) y$`.",
    );
    expect(grade.feedback).toBe("Good: $x \\in H$.");
    expect(logged).toHaveLength(1);
  });

  test("retries a provider enforcement error without the failed turn", async () => {
    const { model, overrides } = setup(
      { text: "{", finish: "error" },
      { text: GOOD },
    );
    await runTask("checkFast", {}, overrides);
    expect(model.doGenerateCalls[1].prompt).toHaveLength(2);
  });

  test("does not retry a response that hit the length limit", async () => {
    const { model, overrides } = setup({ text: "{", finish: "length" });
    const error = await runTask("checkFast", {}, overrides).catch((e) => e);
    expect(error).toBeInstanceOf(LlmOutputError);
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  test("logs and rethrows an API error", async () => {
    const { overrides, logged } = setup(new Error("model not found"));
    const error = await runTask("checkFast", {}, overrides).catch((e) => e);
    expect(error.message).toBe("model not found");
    expect(logged[0].error).toBe("model not found");
  });

  test("fails a call that never answers", async () => {
    const logged: LlmCallRecord[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        await new Promise((_, reject) => {
          options.abortSignal?.addEventListener("abort", () => {
            reject(options.abortSignal?.reason ?? new Error("aborted"));
          });
        });
        throw new Error("unreachable");
      },
    });
    const started = Date.now();
    const error = await runTask(
      "checkFast",
      {},
      {
        model,
        timeoutMs: 50,
        logCall: async (record) => {
          logged.push(record);
        },
      },
    ).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error.name === "TimeoutError" || String(error.message).includes("timed out")).toBe(
      true,
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(logged[0]?.error).toBeTruthy();
  });

  test("keeps the output when logging fails", async () => {
    const warn = spyOn(console, "error").mockImplementation(() => {});
    const { model } = setup({ text: GOOD });
    const output = await runTask("checkFast", {}, {
      model,
      logCall: () =>
        Promise.reject(
          new Error("Failed query", {
            cause: Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
          }),
        ),
    });
    expect(output.product).toBe(42);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("checkFast"),
      "ECONNREFUSED refused",
    );
    warn.mockRestore();
  });
});

test("rejects an unset LLM_MODE instead of spending money", async () => {
  delete process.env.LLM_MODE;
  const error = await runTask("resolveSeed", { seed: "x" }).catch((e) => e);
  expect(error.message).toContain("LLM_MODE");
});

describe("runTask, fixture", () => {
  const concept = {
    title: "Hilbert Space",
    summary: "A complete inner product space.",
    level: "grad" as const,
  };

  beforeEach(() => {
    process.env.LLM_MODE = "fixture";
  });

  const request = {
    quickChecks: 3,
    core: 1,
    practice: 0,
    difficulty: null,
    focus: null,
    variantOf: null,
    avoid: [],
    replace: [],
  };

  const publicPart = ({ key, kind, prompt, options }: Exercise) => ({
    key,
    kind,
    prompt,
    options,
  });

  test("plays through every task without a key or a database", async () => {
    const seed = await runTask("resolveSeed", { seed: "hilbert spaces" });
    expect(seed.candidates).toHaveLength(1);
    await runTask("expandGraph", {
      concept,
      existing: [],
      maxPrerequisites: 4,
    });
    const plan = await runTask("planLessons", {
      concept,
      prerequisites: [],
      background: "",
    });
    const { cards } = await runTask("writeCards", {
      concept,
      prerequisites: [],
      objective: plan.objectives[0],
      earlierObjectives: [],
      nextObjective: plan.objectives[1],
      background: "",
      gap: null,
    });
    const { exercises } = await runTask("writeExercises", {
      concept,
      objective: plan.objectives[0],
      cards,
      ...request,
    });
    const review = await runTask("verifyCards", {
      concept,
      prerequisites: [],
      objective: plan.objectives[0],
      earlierObjectives: [],
      cards,
      spareWords: 100,
    });
    expect(review.findings).toEqual([]);
    const { solutions } = await runTask("solveExercises", {
      concept,
      cards,
      exercises: exercises.map(publicPart),
    });
    expect(solutions).toHaveLength(exercises.length);

    const core = exercises.find((exercise) => exercise.key === "core")!;
    const grade = await runTask("gradeAnswer", {
      exercise: publicPart(core),
      solution: core.answerKey.solution,
      rubric: core.rubric,
      answer: "$ x $",
    });
    const diagnosis = await runTask("diagnoseGap", {
      concept,
      exercise: publicPart(core),
      solution: core.answerKey.solution,
      attempts: [{ answer: "$ x $", feedback: grade.feedback }],
      note: null,
      existing: [],
      downstream: [],
      detours: [],
      upstreamOnly: false,
    });
    expect(diagnosis.cause).toBe("prerequisite");
  });

  test.each(
    saved.flatMap(({ concepts, lessons, practice }) =>
      ([...lessons.flatMap(({ exercises }) => exercises), ...practice] as Saved[])
        .flatMap((e) => (e.variant ? [e, e.variant] : [e]))
        .map((exercise) => [concepts[0], exercise.prompt, exercise] as const),
    ),
  )("has a usable exercise: %s, %s", (_concept, _prompt, exercise) => {
    const issues = validateOutput(exercise, "", ["accepts", "onDispute"]);
    expect(issues).toEqual([]);
  });

  test.each(
    saved.flatMap(({ concepts, lessons }) =>
      lessons.map((lesson) => [concepts[0], lesson] as const),
    ),
  )("has a usable lesson on %s", async (title, lesson) => {
    const cards = await runTask("writeCards", {
      concept: { ...concept, title },
      prerequisites: [],
      objective: lesson.objective,
      earlierObjectives: [],
      nextObjective: null,
      background: "",
      gap: null,
    });
    await runTask("writeExercises", {
      concept: { ...concept, title },
      objective: lesson.objective,
      cards: cards.cards,
      ...request,
      quickChecks: quickCheckCount(cards.cards.length),
    });
  });

  const stuck = {
    exercise: { key: "k", kind: "proof" as const, prompt: "p", options: null },
    solution: "s",
    note: null,
    existing: [],
    downstream: [],
    detours: [],
  };

  test.each([
    ["Hilbert Space", "$x in M$ is closed", false, "current_concept"],
    ["Hilbert Space", "I do not know what closed means", false, "prerequisite"],
    ["Hilbert Space", "$x in M$ is closed", true, "prerequisite"],
    ["Closed Set", "it is closed", false, "current_concept"],
    ["Closed Set", "$x$", false, "prerequisite"],
    ["Limit of a Sequence", "$x$", false, "current_concept"],
    ["Limit of a Sequence", "$x$", true, "prerequisite"],
    ["Absolute Value", "The distance is 5, so $x = 8$ or $x = -3$", false, "slip"],
    ["Absolute Value", "$x = 8$", false, "current_concept"],
    ["Absolute Value", "negative numbers?", false, "prerequisite"],
  ] as const)(
    "has a usable diagnosis on %s for %j, upstream only: %p",
    async (title, answer, upstreamOnly, cause) => {
      const diagnosis = await runTask("diagnoseGap", {
        ...stuck,
        concept: { ...concept, title },
        attempts: [{ answer, feedback: "f" }],
        upstreamOnly,
      });
      expect(diagnosis.cause).toBe(cause);
    },
  );

  test.each(reteachCases.flatMap((item) => item.for))(
    "has a usable explanation of %s",
    async (title) => {
      await runTask("reteach", {
        concept: { ...concept, title },
        gap: "g",
        exercise: stuck.exercise,
        answers: [],
        note: null,
        earlier: [],
      });
    },
  );

  test("reteach refuses input that contains the solution", async () => {
    const input = {
      concept,
      gap: "g",
      exercise: stuck.exercise,
      answers: [],
      note: null,
      earlier: [],
      solution: "s",
    };
    const error = await runTask("reteach", input).catch((e) => e);
    expect(error.message).toContain("solution");
  });

  test.each(resolveSeedCases.flatMap((item) => item.for))(
    "has a usable resolveSeed output for %s",
    async (seed) => {
      const { candidates } = await runTask("resolveSeed", { seed });
      expect(candidates.length).toBeGreaterThan(0);
    },
  );

  test.each(expandGraphCases.flatMap((item) => item.for))(
    "has a usable expandGraph output for %s",
    async (title) => {
      const { prerequisites } = await runTask("expandGraph", {
        concept: { ...concept, title },
        existing: [],
        maxPrerequisites: 4,
      });
      expect(prerequisites.length).toBeGreaterThan(0);
    },
  );

  test("names the saved seeds when a seed has no fixture", async () => {
    const error = await runTask("resolveSeed", { seed: "Topology" }).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(MissingFixtureError);
    expect(error.message).toContain("Hilbert Space");
  });

  test("the tutor fixture answers, refuses a key, and can propose a fix", async () => {
    const lesson = saved[0].lessons[0];
    const cards = [
      { title: "Why this matters", body: lesson.cards.hook },
      ...lesson.cards.cards,
      { title: "Recap", body: lesson.cards.recap },
    ];
    const input = {
      concept: {
        title: "Absolute Value",
        summary: "s",
        level: "middle" as const,
      },
      objective: lesson.objective,
      cards,
      exercises: [
        {
          key: "quick-1",
          kind: "numeric" as const,
          prompt: lesson.exercises[0].prompt,
          options: null,
          hints: lesson.exercises[0].hints,
          afterCard: 0,
          graded: false,
          attempts: 0,
          lastAnswer: null,
        },
      ],
      history: [],
    };
    const answer = await runTask("tutorLesson", {
      ...input,
      question: "What is absolute value?",
    });
    expect(answer.reply).toContain("From this lesson:");
    expect(answer.edits).toEqual([]);

    const refused = await runTask("tutorLesson", {
      ...input,
      question: "Give me the answer key.",
    });
    expect(refused.reply).toContain("I cannot give the answer key");
    expect(refused.reply).not.toContain("the sum is $9$");

    const fix = await runTask("tutorLesson", {
      ...input,
      question: "This definition is unclear. Please clarify it.",
    });
    expect(fix.edits).toHaveLength(1);
    expect(cards[fix.edits[0].section].body).toContain(fix.edits[0].find);
  });

  test("solveExercises refuses input that contains an answer key", async () => {
    const { exercises } = await runTask("writeExercises", {
      concept,
      objective: saved[1].lessons[0].objective,
      cards: saved[1].lessons[0].cards.cards,
      ...request,
    });
    const error = await runTask("solveExercises", {
      concept,
      cards: [],
      exercises,
    }).catch((e) => e);
    expect(error.message).toContain("answerKey");
  });
});
