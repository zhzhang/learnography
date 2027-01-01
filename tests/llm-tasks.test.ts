import { describe, expect, test } from "bun:test";
import { diagnoseGap } from "@/llm/tasks/diagnose-gap";
import { reteach } from "@/llm/tasks/reteach";
import { expandGraph } from "@/llm/tasks/expand-graph";
import { gradeAnswer, regradeAnswer } from "@/llm/tasks/grade-answer";
import { resolveSeed } from "@/llm/tasks/resolve-seed";
import { writeCards } from "@/llm/tasks/write-cards";
import type { TaskOutput } from "@/llm/tasks";
import { planLessons } from "@/llm/tasks/plan-lessons";
import { compareVariant } from "@/llm/tasks/compare-variant";
import { verifyLesson } from "@/llm/tasks/verify-lesson";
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
    objective: "o",
    earlierObjectives: [],
    nextObjective: null,
    background: "",
    gap: null,
  };
  expect(writeCards.check!(lesson("$a + b + c$ ".repeat(600)), input)).toEqual(
    [],
  );
  expect(writeCards.check!(lesson("word ".repeat(701)), input)).toHaveLength(1);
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
    variantOf: null,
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

  test("a variant keeps the kind of its exercise", () => {
    const variant = (kind: "proof" | "formula") =>
      writeExercises.check!(
        output(core),
        { ...input, quickChecks: 0, core: 1, variantOf: { kind, prompt: "old" } },
      );
    expect(variant("proof")).toEqual([]);
    expect(variant("formula")).toEqual([
      expect.stringContaining("must stay formula"),
    ]);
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

describe("compareVariant", () => {
  const match = {
    sameIdea: true,
    sameSteps: true,
    sameLength: true,
    newConcepts: [] as string[],
    problem: null,
  };

  test("a match has no problem, and a mismatch must say why", () => {
    expect(compareVariant.check!(match, {} as never)).toEqual([]);
    expect(
      compareVariant.check!({ ...match, sameSteps: false }, {} as never),
    ).toEqual([expect.stringContaining("problem")]);
    expect(
      compareVariant.check!(
        { ...match, sameSteps: false, problem: "adds a new norm" },
        {} as never,
      ),
    ).toEqual([]);
    expect(
      compareVariant.check!(
        { ...match, problem: "too hard" },
        {} as never,
      ),
    ).toEqual([expect.stringContaining("null")]);
  });
});

describe("verifyLesson", () => {
  const input = {
    concept,
    cards: [
      { title: "Intro", body: "one two three" },
      { title: "Card", body: "one two three" },
    ],
    exercises: [],
    maxWords: 20,
  };
  type Output = TaskOutput<"verifyLesson">;
  type Term = Output["checklist"]["terms"][number];
  type Claim = Output["checklist"]["claims"][number];

  const check = ({
    term = {},
    claim = {},
    fixes = [],
  }: {
    term?: Partial<Term>;
    claim?: Partial<Claim>;
    fixes?: { card: number; replacement: string }[];
  }) =>
    verifyLesson.check!(
      {
        checklist: {
          terms: [
            {
              term: "complete",
              card: 1,
              status: "defined",
              failingCase: "given",
              evidence: "",
              ...term,
            },
          ],
          claims: [
            {
              claim: "C is complete",
              card: 1,
              status: "proved",
              evidence: "",
              ...claim,
            },
          ],
        },
        cardErrors: fixes.map((fix) => ({ problem: "p", ...fix })),
        solutions: [],
      },
      input,
    );
  const fix = { card: 1, replacement: "fixed" };

  test("accepts a checklist without gaps", () => {
    expect(check({})).toEqual([]);
    expect(check({ term: { status: "assumed", failingCase: null } })).toEqual(
      [],
    );
    expect(check({ claim: { status: "labelled" } })).toEqual([]);
  });

  test.each([
    ["an undefined term", { term: { status: "missing", failingCase: null } }],
    ["a missing failing case", { term: { failingCase: "missing" } }],
    ["an unproved fact", { claim: { status: "unsupported" } }],
    ["a false sentence", { claim: { status: "false" } }],
  ] as const)("does not let %s pass without a correction", (_name, gap) => {
    expect(check(gap)).toEqual([
      expect.stringContaining("no entry for card 1"),
    ]);
    expect(check({ ...gap, fixes: [{ ...fix, card: 0 }] })).toHaveLength(1);
    expect(check({ ...gap, fixes: [fix] })).toEqual([]);
  });

  test("a defined term needs a verdict on its failing case", () => {
    expect(check({ term: { failingCase: null } })).toHaveLength(1);
  });

  test("cannot be left empty when there are cards", () => {
    const empty = {
      checklist: { terms: [], claims: [] },
      cardErrors: [],
      solutions: [],
    };
    expect(verifyLesson.check!(empty, input)).toHaveLength(1);
    expect(verifyLesson.check!(empty, { ...input, cards: [] })).toEqual([]);
  });

  test("corrects a card once and keeps the word limit", () => {
    expect(check({ fixes: [fix, fix] })).toEqual([
      expect.stringContaining("more than one entry"),
    ]);
    const long = (words: number) => ({
      card: 1,
      replacement: "word ".repeat(words),
    });
    // 4 words in the first card, and the title of the second.
    expect(check({ fixes: [long(15)] })).toEqual([]);
    expect(check({ fixes: [long(16)] })).toEqual([
      expect.stringContaining("21 words"),
    ]);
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

describe("diagnoseGap", () => {
  const input = {
    concept,
    exercise: { key: "k", kind: "proof" as const, prompt: "p", options: null },
    solution: "s",
    attempts: [],
    note: null,
    existing: [field],
    downstream: [{ id: "later-id", title: "Hilbert Space", aliases: [] }],
    detours: [],
    upstreamOnly: false,
  };
  const check = (
    cause: "slip" | "current_concept" | "prerequisite",
    existingConceptId: string | null,
    upstreamOnly = false,
  ) =>
    diagnoseGap.check!(
      { evidence: "e", gap: "g", cause, existingConceptId, newConcept: null },
      { ...input, upstreamOnly },
    );

  test("names a concept only for a prerequisite gap", () => {
    expect(check("prerequisite", "field-id")).toEqual([]);
    expect(check("prerequisite", null)).toHaveLength(1);
    expect(check("slip", null)).toEqual([]);
    expect(check("slip", "field-id")).toHaveLength(1);
  });

  test("accepts nothing but a prerequisite when the gap must be upstream", () => {
    expect(check("prerequisite", "field-id", true)).toEqual([]);
    expect(check("current_concept", null, true)).toHaveLength(1);
    expect(check("slip", null, true)).toHaveLength(1);
  });

  test("rejects a concept that builds on this one, by id and by name", () => {
    expect(check("prerequisite", "later-id")).toHaveLength(1);
    const newConcept = {
      title: "hilbert space",
      aliases: [],
      summary: "s",
      level: "grad" as const,
      domain: "d",
    };
    const named = diagnoseGap.check!(
      {
        evidence: "e",
        gap: "g",
        cause: "prerequisite",
        existingConceptId: null,
        newConcept,
      },
      input,
    );
    expect(named).toEqual([expect.stringContaining("does not come before")]);
  });
});

test("reteach limits the words", () => {
  const input = {
    concept,
    gap: "g",
    exercise: { key: "k", kind: "proof" as const, prompt: "p", options: null },
    answers: [],
    note: null,
    earlier: [],
  };
  const check = (words: number) =>
    reteach.check!({ title: "t", body: "w ".repeat(words) }, input);
  expect(check(200)).toEqual([]);
  expect(check(230)).toHaveLength(1);
});

test("a diagnosis, an explanation and detour cards show quoted Typst as code", () => {
  const exercise = {
    key: "k",
    kind: "proof" as const,
    prompt: "p",
    options: null,
  };
  const quote = "You wrote $x in H$.";
  const shown = "You wrote `$x in H$`.";
  const diagnosis = diagnoseGap.tidy!(
    {
      evidence: quote,
      cause: "slip",
      gap: quote,
      existingConceptId: null,
      newConcept: null,
    },
    {
      concept,
      exercise,
      solution: "s",
      attempts: [{ answer: "Let $x in H$.", feedback: "f" }],
      note: null,
      existing: [],
      downstream: [],
      detours: [],
      upstreamOnly: false,
    },
  );
  expect(diagnosis).toMatchObject({ evidence: shown, gap: shown });

  const answers = ["Let $x in H$."];
  const explanation = reteach.tidy!(
    { title: "t", body: quote },
    { concept, gap: "g", exercise, answers, note: null, earlier: [] },
  );
  expect(explanation.body).toBe(shown);

  const lesson = {
    hook: quote,
    cards: [{ title: "t", body: quote }],
    recap: "$x \\in H$",
    nextPreview: null,
  };
  const input = {
    concept,
    objective: "o",
    earlierObjectives: [],
    nextObjective: null,
    background: "",
  };
  const gap = { missing: "m", exercise: "e", answers, note: null };
  expect(writeCards.tidy!(lesson, { ...input, gap })).toEqual({
    hook: shown,
    cards: [{ title: "t", body: shown }],
    recap: "$x \\in H$",
    nextPreview: null,
  });
  expect(writeCards.tidy!(lesson, { ...input, gap: null })).toBe(lesson);
});
