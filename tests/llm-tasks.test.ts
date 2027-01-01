import { describe, expect, test } from "bun:test";
import { diagnoseGap } from "@/llm/tasks/diagnose-gap";
import { expandGraph } from "@/llm/tasks/expand-graph";
import { gradeAnswer, regradeAnswer } from "@/llm/tasks/grade-answer";
import { resolveSeed } from "@/llm/tasks/resolve-seed";
import { writeCards } from "@/llm/tasks/write-cards";
import { planLessons } from "@/llm/tasks/plan-lessons";
import { rewriteSections } from "@/llm/tasks/rewrite-sections";
import { verifyCards } from "@/llm/tasks/verify-cards";
import {
  type Exercise,
  type RejectedExercise,
  writeExercises,
} from "@/llm/tasks/write-exercises";

const concept = { title: "Limit", summary: "s", level: "undergrad" as const };
const field = { id: "field-id", title: "Field", aliases: [] };

describe("expandGraph", () => {
  const input = { concept, existing: [field], maxPrerequisites: 1 };
  const existing = {
    existingConceptId: "field-id",
    newConcept: null,
    reason: "r",
  };

  test("accepts a listed concept", () => {
    expect(expandGraph.check!({ prerequisites: [existing] }, input)).toEqual([]);
  });

  test.each([
    ["an invented id", [{ ...existing, existingConceptId: "nope" }]],
    ["no concept at all", [{ ...existing, existingConceptId: null }]],
    ["too many prerequisites", [existing, existing]],
  ])("rejects %s", (_name, prerequisites) => {
    expect(expandGraph.check!({ prerequisites }, input)).toHaveLength(1);
  });
});

test("resolveSeed needs distinct titles to choose from", () => {
  const candidate = (title: string) => ({
    title,
    aliases: [],
    summary: "s",
    level: "undergrad" as const,
    domain: "d",
  });
  const check = (...titles: string[]) =>
    resolveSeed.check!({ candidates: titles.map(candidate) }, { seed: "kernel" });
  expect(check("Kernel (algebra)", "Kernel (computing)")).toEqual([]);
  expect(check("Kernel", "kernel")).toHaveLength(1);
});

test("writeCards limits the words and counts a formula as one", () => {
  const lesson = (body: string) => ({
    hook: "h",
    cards: [{ title: "t", body }],
    recap: "r",
    nextPreview: null,
  });
  const input = {
    concept,
    prerequisites: [],
    objective: "o",
    earlierObjectives: [],
    nextObjective: null,
    background: "",
    gap: null,
  };
  expect(writeCards.check!(lesson("$a + b + c$ ".repeat(600)), input)).toEqual(
    [],
  );
  expect(writeCards.check!(lesson("word ".repeat(651)), input)).toHaveLength(1);
});

describe("writeExercises", () => {
  const input = {
    concept,
    objective: "o",
    cards: [{ title: "t", body: "b" }],
    quickChecks: 1,
    core: 0,
    practice: 0,
    difficulty: null,
    focus: null,
    avoid: [] as string[],
    replace: [] as RejectedExercise[],
  };
  const valid: Exercise = {
    key: "q1",
    kind: "multiple_choice",
    prompt: "p",
    options: ["a", "b"],
    afterCard: 0,
    difficulty: 1,
    hints: [],
    answerKey: {
      solution: "s",
      correctOption: 1,
      numericValue: null,
      tolerance: null,
    },
    rubric: [],
  };
  const output = (...exercises: Exercise[]) => ({
    designs: exercises.map(({ key, rubric }) => ({
      key,
      nearest: "",
      difference: "",
      skills: rubric.map(({ id }) => id),
    })),
    exercises,
  });
  const check = (...exercises: Exercise[]) =>
    writeExercises.check!(output(...exercises), input);
  const core: Exercise = {
    ...valid,
    key: "core",
    kind: "proof",
    options: null,
    afterCard: null,
    rubric: [{ id: "r1", criterion: "c", points: 1 }],
  };

  test("accepts a valid quick check", () => {
    expect(check(valid)).toEqual([]);
  });

  test("rejects what code could not grade or place", () => {
    const key = valid.answerKey;
    expect(
      check({ ...valid, answerKey: { ...key, correctOption: 2 } }),
    ).toHaveLength(1);
    expect(check({ ...valid, kind: "numeric", options: null })).toHaveLength(1);
    expect(check({ ...valid, kind: "proof", options: null })).toEqual([
      expect.stringContaining("rubric"),
      expect.stringContaining("a quick check cannot be proof"),
    ]);
    expect(check({ ...valid, afterCard: 1 })).toHaveLength(1);
    expect(check(valid, valid)).toHaveLength(2);
  });

  test("rejects a wrong number of exercises", () => {
    const lesson = { ...input, core: 1 };
    const run = (...exercises: Exercise[]) =>
      writeExercises.check!(output(...exercises), lesson);
    expect(run(valid, core)).toEqual([]);
    expect(run(valid)).toEqual([expect.stringContaining("expected 1 with")]);
    expect(run(core)).toEqual([
      expect.stringContaining("expected 1 quick checks"),
    ]);
  });

  test("rejects a core exercise that code would grade", () => {
    const issues = writeExercises.check!(
      output(valid, { ...valid, key: "core", afterCard: null }),
      { ...input, core: 1 },
    );
    expect(issues).toEqual([expect.stringContaining("core exercise")]);
  });

  test("needs one distinct skill for each rubric item", () => {
    const rubric = ["r1", "r2"].map((id) => ({ id, criterion: id, points: 1 }));
    const lesson = { ...input, core: 1 };
    const written = output(valid, { ...core, rubric });
    const run = (...skills: string[]) =>
      writeExercises.check!(
        {
          ...written,
          designs: written.designs.map((d) =>
            d.key === "core" ? { ...d, skills } : d,
          ),
        },
        lesson,
      );
    expect(run("a", "b")).toEqual([]);
    expect(run("a")).toEqual([expect.stringContaining("1 skills for 2")]);
    expect(run("a", "a")).toEqual([expect.stringContaining("more than one")]);
  });

  test("rejects a prompt that was used before", () => {
    const issues = writeExercises.check!(output(valid), {
      ...input,
      avoid: ["p"],
    });
    expect(issues).toEqual([expect.stringContaining("repeats")]);
  });

  test("a replacement keeps its key and its card", () => {
    const old = { key: "q1", kind: valid.kind, prompt: "old", problem: "x" };
    const replace = (afterCard: number | null, ...exercises: Exercise[]) =>
      writeExercises.check!(output(...exercises), {
        ...input,
        core: 1,
        replace: [{ ...old, afterCard }],
      });
    expect(replace(0, valid)).toEqual([]);
    expect(replace(null, valid)).toHaveLength(1);
    expect(replace(0, { ...valid, key: "q2" })).toHaveLength(2);
  });
});

describe("the checks of a lesson", () => {
  const cards = [
    { title: "Intro", body: "one two three" },
    { title: "Card", body: "one two three" },
  ];

  test("a finding must name an existing card", () => {
    const check = (card: number) =>
      verifyCards.check!(
        {
          checklist: { terms: [], claims: [] },
          findings: [
            {
              card,
              kind: "false",
              subject: "s",
              impact: "",
              blocks: true,
              problem: "p",
              edits: [],
            },
          ],
        },
        {
          concept,
          prerequisites: [],
          objective: "o",
          earlierObjectives: [],
          cards,
          spareWords: 0,
        },
      );
    expect(check(1)).toEqual([]);
    expect(check(2)).toEqual([expect.stringContaining("no card 2")]);
  });

  test("a rewrite covers each card with a problem and keeps the limit", () => {
    const problem = { card: 1, subject: "s", problem: "p", suggestion: "" };
    const check = (...sections: { card: number; body: string }[]) =>
      rewriteSections.check!(
        { sections },
        {
          concept,
          prerequisites: [],
          objective: "o",
          cards,
          problems: [problem, problem],
          maxWords: 8,
        },
      );
    expect(check({ card: 1, body: "one two $a b c$" })).toEqual([]);
    expect(check({ card: 1, body: "one two three four" })).toEqual([
      expect.stringContaining("9 words"),
    ]);
    expect(check({ card: 0, body: "x" })).toHaveLength(2);
  });
});

test("planLessons must justify every lesson after the first", () => {
  const input = { concept, prerequisites: [], background: "" };
  const check = (objectives: string[], whyNotFewer: string) =>
    planLessons.check!({ essentials: ["e"], whyNotFewer, objectives }, input);
  expect(check(["a"], "")).toEqual([]);
  expect(check(["a", "b"], "The proof fills a lesson.")).toEqual([]);
  expect(check(["a", "b"], " ")).toHaveLength(1);
});

test("gradeAnswer must mark each rubric item exactly once", () => {
  const item = (rubricId: string) => ({ rubricId, evidence: "e", met: true });
  const input = {
    exercise: { key: "k", kind: "proof" as const, prompt: "p", options: null },
    solution: "s",
    rubric: [
      { id: "r1", criterion: "c", points: 1 },
      { id: "r2", criterion: "c", points: 1 },
    ],
    answer: "a",
  };
  const check = (...ids: string[]) =>
    gradeAnswer.check!({ items: ids.map(item), feedback: "f" }, input);
  expect(check("r2", "r1")).toEqual([]);
  expect(check("r1")).toHaveLength(1);
  expect(check("r1", "r2", "r2")).toHaveLength(1);
  expect(check("r1", "r2", "r3")).toHaveLength(1);

  const regrade = (...ids: string[]) =>
    regradeAnswer.check!(
      { items: ids.map((id) => ({ ...item(id), quote: null })), feedback: "f" },
      { ...input, firstGrade: [], objection: null },
    );
  expect(regrade("r1", "r2")).toEqual([]);
  expect(regrade("r1")).toHaveLength(1);
});

test("diagnoseGap names a concept only for a prerequisite gap", () => {
  const input = {
    concept,
    exercise: { key: "k", kind: "proof" as const, prompt: "p", options: null },
    solution: "s",
    attempts: [],
    note: null,
    existing: [field],
  };
  const check = (
    cause: "slip" | "prerequisite",
    existingConceptId: string | null,
  ) =>
    diagnoseGap.check!(
      { evidence: "e", gap: "g", cause, existingConceptId, newConcept: null },
      input,
    );
  expect(check("prerequisite", "field-id")).toEqual([]);
  expect(check("prerequisite", null)).toHaveLength(1);
  expect(check("slip", null)).toEqual([]);
  expect(check("slip", "field-id")).toHaveLength(1);
});
