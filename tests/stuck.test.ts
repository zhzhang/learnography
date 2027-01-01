import { describe, expect, test } from "bun:test";
import {
  type Cause,
  currentTries,
  currentVersions,
  decideNext,
  type HelpView,
  mustDetour,
  needsDiagnosis,
  nestedDetours,
  type StuckEvent,
} from "@/domain/stuck";

const event = (
  kind: StuckEvent["kind"],
  cause: Cause | null = null,
  explained = false,
): StuckEvent => ({ kind, cause, explained });
const miss = (cause?: Cause | null, explained?: boolean) =>
  event("miss", cause, explained);
const asked = (cause?: Cause | null, explained?: boolean) =>
  event("asked", cause, explained);
const pass = event("pass");
const blank = event("blank");

describe("needsDiagnosis", () => {
  test.each<[string, StuckEvent[], boolean]>([
    ["nothing yet", [], false],
    ["one miss", [miss()], false],
    ["two misses", [miss(), miss()], true],
    ["a miss and a blank answer", [miss(), blank], false],
    ["two misses and a blank answer", [miss(), miss(), blank], true],
    ["blank answers", [blank, blank, blank], false],
    ["asked before any attempt", [asked()], true],
    ["asked after a miss", [miss(), asked()], true],
    ["a diagnosed second miss", [miss(), miss("slip")], false],
    ["a new miss after a diagnosis", [miss(), miss("slip"), miss()], true],
    ["a pass", [miss(), miss(), pass], false],
  ])("%s", (_name, history, expected) => {
    expect(needsDiagnosis(history)).toBe(expected);
  });
});

describe("decideNext", () => {
  test.each<[string, StuckEvent[], ReturnType<typeof decideNext>]>([
    ["nothing yet", [], "retry"],
    ["a first miss", [miss("prerequisite")], "retry"],
    ["a second miss without a diagnosis", [miss(), miss()], "retry"],
    ["a slip", [miss(), miss("slip")], "retry"],
    ["a second slip", [miss(), miss("slip"), miss("slip")], "reteach"],
    ["a gap in the concept", [miss(), miss("current_concept")], "reteach"],
    ["a prerequisite gap", [miss(), miss("prerequisite")], "detour"],
    ["asked, with a slip", [asked("slip")], "retry"],
    ["asked, with a gap in the concept", [asked("current_concept")], "reteach"],
    ["asked, with a prerequisite gap", [asked("prerequisite")], "detour"],
    [
      "a slip after blank answers",
      [blank, miss(), blank, miss("slip"), blank],
      "retry",
    ],
    [
      "a pass",
      [miss(), miss("current_concept", true), miss("prerequisite"), pass],
      "retry",
    ],
    [
      "a third miss after a re-explanation",
      [miss(), miss("current_concept", true), miss("current_concept")],
      "detour",
    ],
    [
      "a third miss after a re-explanation, called a slip",
      [miss(), miss("current_concept", true), miss("slip")],
      "detour",
    ],
    [
      "asked twice, with a re-explanation between",
      [asked("current_concept", true), asked("current_concept")],
      "detour",
    ],
    [
      "a third miss without a re-explanation",
      [miss(), miss("slip"), miss("current_concept")],
      "reteach",
    ],
  ])("%s", (_name, history, expected) => {
    expect(decideNext(history, false)).toBe(expected);
  });

  test.each<[string, StuckEvent[], ReturnType<typeof decideNext>]>([
    ["a slip", [miss(), miss("slip")], "retry"],
    ["a prerequisite gap", [miss(), miss("prerequisite")], "reteach"],
    [
      "a third miss after a re-explanation",
      [miss(), miss("prerequisite", true), miss("prerequisite")],
      "reteach",
    ],
  ])("a foundational concept never detours: %s", (_name, history, expected) => {
    expect(decideNext(history, true)).toBe(expected);
  });
});

test("only a failed re-explanation forces a detour, before its diagnosis", () => {
  const explained = miss("current_concept", true);
  expect(mustDetour([miss(), explained, miss()], false)).toBe(true);
  expect(mustDetour([miss(), explained, miss()], true)).toBe(false);
  expect(mustDetour([miss(), explained, blank], false)).toBe(false);
  expect(mustDetour([miss(), miss("slip"), miss()], false)).toBe(false);
  expect(mustDetour([explained, miss()], false)).toBe(false);
});

describe("currentVersions", () => {
  const original = { id: "a", variantOfId: null };
  const variant = { id: "b", variantOfId: "a" };
  const second = { id: "c", variantOfId: "b" };
  const all = [original, variant, second];
  const waiting = (): { passed: boolean; help: HelpView } => ({
    passed: false,
    help: {
      kind: "detour",
      detourId: "d",
      concept: "c",
      gap: "g",
      sessionId: null,
    },
  });
  const passed = { passed: true, help: null };
  const ids = (...args: Parameters<typeof currentVersions>) =>
    currentVersions(...args).map(({ id }) => id);

  test("a variant stays hidden until the side quest is over", () => {
    expect(ids([original, variant], { a: waiting() })).toEqual(["a"]);
    expect(ids([original, variant], { a: { passed: false, help: null } })).toEqual(
      ["b"],
    );
  });

  test("a passed original needs no variant", () => {
    expect(ids([original, variant], { a: passed })).toEqual(["a"]);
  });

  test("a variant can have a variant", () => {
    expect(ids(all, { b: waiting() })).toEqual(["b"]);
    expect(ids(all, {})).toEqual(["c"]);
    expect(ids(all, { b: passed })).toEqual(["b"]);
  });

  test("other exercises keep their place", () => {
    const other = { id: "x", variantOfId: null };
    expect(ids([other, variant, original], {})).toEqual(["x", "b"]);
  });
});

describe("currentTries", () => {
  const row = (
    id: string,
    score: number | null,
    revises: string | null = null,
    diagnosis: string | null = null,
  ) => ({
    id,
    score,
    feedback: score === null ? null : { blank: false, revises },
    diagnosis,
  });

  test("a revision replaces the try it reopens", () => {
    expect(
      currentTries([row("a", 0.4), row("b", 0.5, "a")]).map(({ id, score }) => ({
        id,
        score,
      })),
    ).toEqual([{ id: "a", score: 0.5 }]);
  });

  test("a later revision still belongs to the same try", () => {
    expect(
      currentTries([
        row("a", 0.4),
        row("b", 1, "a"),
        row("c", 0.2, "b"),
      ]).map(({ id, score }) => ({ id, score })),
    ).toEqual([{ id: "a", score: 0.2 }]);
  });

  test("a new try after help stays a separate miss", () => {
    expect(
      currentTries([
        row("a", 0.4, null, "slip"),
        row("asked", null),
        row("b", 0.3),
      ]).map(({ id }) => id),
    ).toEqual(["a", "asked", "b"]);
  });

  test("a revision keeps the diagnosis of the try it replaces", () => {
    expect(
      currentTries([row("a", 0.4, null, "slip"), row("b", 0.5, "a")])[0]
        .diagnosis,
    ).toBe("slip");
  });
});

test("nestedDetours goes down to any depth", () => {
  const detour = (id: string, parentDetourId: string | null) => ({
    id,
    parentDetourId,
  });
  const all = [
    detour("c", "b"),
    detour("a", null),
    detour("b", "a"),
    detour("x", null),
  ];
  expect(nestedDetours("a", all)).toEqual(["b", "c"]);
  expect(nestedDetours("c", all)).toEqual([]);
});
