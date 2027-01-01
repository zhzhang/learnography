import { describe, expect, test } from "bun:test";
import { proposeRefactor, type RefactorChange } from "@/llm/tasks/propose-refactor";
import { rewriteConcepts } from "@/llm/tasks/rewrite-concepts";

const concept = (id: string, title: string) => ({
  id,
  title,
  aliases: [],
  summary: "s",
  level: "undergrad" as const,
  domain: "d",
  prerequisites: [] as string[],
  dependents: [] as string[],
  lessons: [],
  finishedExercises: [] as { id: string; kind: "proof"; prompt: string }[],
});

const scope = {
  request: "Give Parseval's identity its own topic.",
  concepts: [
    {
      ...concept("dft", "Discrete Fourier Transform"),
      prerequisites: ["complex"],
      dependents: ["fft"],
      finishedExercises: [
        { id: "energy", kind: "proof" as const, prompt: "Prove that ..." },
      ],
    },
  ],
  others: [
    { id: "complex", title: "Complex Number", aliases: [] },
    { id: "fft", title: "Fast Fourier Transform", aliases: ["FFT"] },
  ],
};

const kept = {
  existingConceptId: "dft",
  title: "Discrete Fourier Transform",
  covers: "c",
};
const parseval = {
  existingConceptId: null,
  title: "Parseval's Identity",
  covers: "c",
};
const extract: RefactorChange = {
  kind: "extract",
  sourceIds: ["dft"],
  targets: [kept, parseval],
  exercises: [
    {
      exerciseId: "energy",
      existingConceptId: null,
      newTitle: parseval.title,
      reason: "r",
    },
  ],
  reason: "r",
};

describe("proposeRefactor", () => {
  const check = (...changes: RefactorChange[]) =>
    proposeRefactor.check!(
      { reply: "r", changes },
      { ...scope, history: [] },
    );

  test("accepts an extraction and no change at all", () => {
    expect(check(extract)).toEqual([]);
    expect(check()).toEqual([]);
  });

  test.each<[string, Partial<RefactorChange>]>([
    ["a source outside the scope", { sourceIds: ["complex"] }],
    ["a split that drops the source", { targets: [parseval, parseval] }],
    ["a merge of one concept", { kind: "merge", targets: [kept] }],
    [
      "a new target that is listed under another name",
      { targets: [kept, { ...parseval, title: "FFT" }] },
    ],
    [
      "a renamed concept that is not a source",
      {
        targets: [
          kept,
          { existingConceptId: "fft", title: "Butterfly", covers: "c" },
        ],
      },
    ],
  ])("rejects %s", (_name, change) => {
    expect(check({ ...extract, ...change })).not.toEqual([]);
  });
});

describe("the finished exercises in a proposal", () => {
  const place = (
    existingConceptId: string | null,
    newTitle: string | null,
  ) => ({ exerciseId: "energy", existingConceptId, newTitle, reason: "r" });
  const check = (...exercises: RefactorChange["exercises"]) =>
    proposeRefactor.check!(
      { reply: "r", changes: [{ ...extract, exercises }] },
      { ...scope, history: [] },
    );

  test.each([
    ["the source", place("dft", null)],
    ["a concept outside the change", place("fft", null)],
    ["no concept", place(null, null)],
  ])("can belong to %s", (_name, exercise) => {
    expect(check(exercise)).toEqual([]);
  });

  test.each([
    ["left out", []],
    ["listed twice", [place("dft", null), place("dft", null)]],
    ["in two concepts", [place("dft", parseval.title)]],
    ["in an unknown concept", [place("nope", null)]],
    ["in a target that does not exist", [place(null, "Plancherel Theorem")]],
  ])("cannot be %s", (_name, exercises) => {
    expect(check(...exercises)).toHaveLength(1);
  });

  test.each([
    ["in the same change", []],
    ["in another change", [{ ...extract, exercises: [place("dup", null)] }]],
  ])("cannot go to a concept that is merged away %s", (_name, more) => {
    const merge: RefactorChange = {
      kind: "merge",
      sourceIds: more.length > 0 ? ["dup", "copy"] : ["dft", "copy"],
      targets: [{ ...kept, existingConceptId: "copy", title: "DFT" }],
      exercises: more.length > 0 ? [] : [place("dft", null)],
      reason: "r",
    };
    expect(
      proposeRefactor.check!(
        { reply: "r", changes: [merge, ...more] },
        {
          ...scope,
          concepts: [
            ...scope.concepts,
            concept("copy", "DFT"),
            concept("dup", "Finite Fourier Transform"),
          ],
          history: [],
        },
      ),
    ).toEqual([
      expect.stringContaining("is not a listed concept that remains"),
    ]);
  });
});

describe("rewriteConcepts", () => {
  const link = (existingConceptId: string | null, newTitle: string | null) => ({
    existingConceptId,
    newTitle,
    reason: "r",
  });
  const node = (
    existingConceptId: string | null,
    title: string,
    ...prerequisites: ReturnType<typeof link>[]
  ) => ({
    existingConceptId,
    title,
    aliases: [],
    summary: "s",
    level: "undergrad" as const,
    domain: "d",
    prerequisites,
  });
  const dft = node("dft", kept.title, link("complex", null));
  const identity = node(null, parseval.title, link("dft", null));
  const output = {
    nodes: [dft, identity],
    dependents: [{ conceptId: "fft", needs: [link("dft", null)] }],
  };
  const check = (changed: Partial<typeof output>) =>
    rewriteConcepts.check!(
      { ...output, ...changed },
      { ...scope, change: extract },
    );

  test("accepts the nodes and edges of the change", () => {
    expect(check({})).toEqual([]);
  });

  test.each<[string, Partial<typeof output>]>([
    ["a missing node", { nodes: [dft] }],
    ["a forgotten dependent", { dependents: [] }],
    [
      "a cycle",
      {
        nodes: [
          node("dft", kept.title, link(null, parseval.title)),
          identity,
        ],
      },
    ],
    [
      "a link to nothing",
      { nodes: [dft, node(null, parseval.title, link(null, "Nothing"))] },
    ],
    [
      "a dependent that needs no target",
      { dependents: [{ conceptId: "fft", needs: [link("complex", null)] }] },
    ],
  ])("rejects %s", (_name, changed) => {
    expect(check(changed)).not.toEqual([]);
  });
});
