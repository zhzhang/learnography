import { describe, expect, test } from "bun:test";
import type { runTask } from "@/llm/run";
import type { TaskInput, TaskName, TaskOutput } from "@/llm/tasks";
import type { Exercise } from "@/llm/tasks/write-exercises";
import { writeCheckedVariant } from "@/server/variant";

const original: Exercise = {
  key: "core",
  kind: "proof",
  prompt: "original prompt",
  options: null,
  afterCard: null,
  difficulty: 3,
  hints: [],
  answerKey: {
    solution: "ORIGINAL KEY",
    correctOption: null,
    numericValue: null,
    tolerance: null,
  },
  rubric: [{ id: "r1", criterion: "uses the definition", points: 1 }],
};

const variant = (prompt: string): Exercise => ({
  ...original,
  prompt,
  answerKey: { ...original.answerKey, solution: `KEY ${prompt}` },
});

const source = {
  concept: { title: "t", summary: "s", level: "grad" as const },
  objective: "o",
  difficulty: 3,
  original,
  lesson: null,
  prerequisites: [],
  avoid: ["original prompt"],
};

const written = (exercise: Exercise) => ({
  designs: [
    {
      key: exercise.key,
      nearest: "",
      difference: "",
      skills: ["uses the definition"],
    },
  ],
  exercises: [exercise],
});

const solved = (exercise: Exercise) => ({
  checklist: { terms: [], claims: [] },
  cardErrors: [],
  solutions: [
    {
      key: exercise.key,
      solution: "independent",
      correctOption: null,
      numericValue: null,
      problem: null,
      weakness: null,
    },
  ],
});

const grade = {
  items: [{ rubricId: "r1", met: true, evidence: "shown" }],
  feedback: "f",
};

const accept = {
  sameIdea: true,
  sameSteps: true,
  sameLength: true,
  newConcepts: [],
  problem: null,
};
const reject = {
  ...accept,
  sameSteps: false,
  problem: "adds a new norm",
};

function script(
  outputs: { [N in TaskName]?: TaskOutput<N>[] },
): { run: typeof runTask; inputs: <N extends TaskName>(task: N) => TaskInput<N>[] } {
  const calls: { task: TaskName; input: unknown }[] = [];
  const run = (async (task: TaskName, input: never) => {
    calls.push({ task, input });
    const output = outputs[task]?.shift();
    if (!output) {
      throw new Error(`Unexpected call to ${task}.`);
    }
    return output;
  }) as unknown as typeof runTask;
  return {
    run,
    inputs: (task) =>
      calls.filter((call) => call.task === task).map((call) => call.input as never),
  };
}

describe("writeCheckedVariant", () => {
  test("keeps a variant that matches, and the solver never sees its key", async () => {
    const next = variant("same work");
    const { run, inputs } = script({
      writeExercises: [written(next)],
      verifyLesson: [solved(next)],
      gradeAnswer: [grade],
      compareVariant: [accept],
    });
    expect(await writeCheckedVariant(source, run)).toEqual(next);
    expect(JSON.stringify(inputs("verifyLesson"))).not.toContain("KEY");
    expect(inputs("compareVariant")[0].original.solution).toBe("ORIGINAL KEY");
    expect(inputs("compareVariant")[0].variant.solution).toBe("KEY same work");
  });

  test("writes a mismatch again with the reason", async () => {
    const first = variant("too hard");
    const second = variant("same work");
    const { run, inputs } = script({
      writeExercises: [written(first), written(second)],
      verifyLesson: [solved(first), solved(second)],
      gradeAnswer: [grade, grade],
      compareVariant: [reject, accept],
    });
    expect((await writeCheckedVariant(source, run))?.prompt).toBe("same work");
    expect(inputs("writeExercises")[1].replace).toEqual([
      expect.objectContaining({ problem: "adds a new norm" }),
    ]);
  });

  test("keeps the original when the second variant still does not match", async () => {
    const first = variant("too hard");
    const second = variant("still too hard");
    const { run, inputs } = script({
      writeExercises: [written(first), written(second)],
      verifyLesson: [solved(first), solved(second)],
      gradeAnswer: [grade, grade],
      compareVariant: [reject, reject],
    });
    expect(await writeCheckedVariant(source, run)).toBeNull();
    expect(inputs("writeExercises")).toHaveLength(2);
  });
});
