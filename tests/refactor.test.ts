import { describe, expect, test } from "bun:test";
import {
  describePlacements,
  placeFinishedExercise,
  planRewrite,
} from "@/domain/refactor";
import { proposeRefactorFixture, rewriteConceptsFixture } from "@/llm/fixtures/propose-refactor";
import { proposeRefactor } from "@/llm/tasks/propose-refactor";
import { rewriteConcepts } from "@/llm/tasks/rewrite-concepts";

const concepts = [
  { id: "abs", title: "Absolute Value" },
  { id: "dist", title: "Distance From Zero" },
];

describe("placeFinishedExercise", () => {
  test("keeps a finished exercise on the concept it still tests", () => {
    const placed = placeFinishedExercise(
      {
        id: "e1",
        conceptId: "abs",
        kind: "numeric",
        prompt: "Compute the Absolute Value of -3.",
      },
      {
        exerciseId: "e1",
        existingConceptId: "abs",
        newTitle: null,
        reason: "It still tests Absolute Value.",
      },
      concepts,
    );
    expect(placed).toMatchObject({ fits: true, toConceptId: "abs" });
  });

  test("moves a finished exercise to the concept it now tests", () => {
    const placed = placeFinishedExercise(
      {
        id: "e2",
        conceptId: "abs",
        kind: "numeric",
        prompt: "What is the Distance From Zero of -4?",
      },
      {
        exerciseId: "e2",
        existingConceptId: null,
        newTitle: "Distance From Zero",
        reason: "It tests Distance From Zero.",
      },
      concepts,
    );
    expect(placed).toMatchObject({
      fits: true,
      fromConceptId: "abs",
      toConceptId: "dist",
    });
  });

  test("keeps a finished exercise that no longer fits anywhere", () => {
    const placed = placeFinishedExercise(
      {
        id: "e3",
        conceptId: "abs",
        kind: "numeric",
        prompt: "Add the Complex Number 1+i to 2-i.",
      },
      {
        exerciseId: "e3",
        existingConceptId: null,
        newTitle: null,
        reason: "No remaining concept covers complex numbers.",
      },
      concepts,
    );
    expect(placed.fits).toBe(false);
    expect(placed.toConceptId).toBeNull();
    expect(describePlacements([placed])[0]).toContain("fits no remaining concept");
  });
});

test("fixture proposeRefactor and rewriteConcepts pass the task checks", () => {
  const input = {
    request: "Distance From Zero should be its own topic.",
    history: [],
    concepts: [
      {
        id: "abs",
        title: "Absolute Value",
        summary: "s",
        level: "middle" as const,
        aliases: [],
        domain: "arithmetic",
        prerequisites: [],
        dependents: [],
        lessons: [],
        finishedExercises: [
          {
            id: "e2",
            kind: "numeric" as const,
            prompt: "What is the Distance From Zero of -4?",
          },
        ],
      },
    ],
    others: [],
  };
  const proposed = proposeRefactorFixture(input);
  expect(proposeRefactor.input.parse(input)).toEqual(input);
  expect(proposeRefactor.check!(proposed, input)).toEqual([]);
  const rewritten = rewriteConceptsFixture({
    ...input,
    change: proposed.changes[0],
  });
  expect(
    rewriteConcepts.check!(rewritten, { ...input, change: proposed.changes[0] }),
  ).toEqual([]);
  const planned = planRewrite({
    change: proposed.changes[0],
    rewrite: rewritten,
    concepts: [
      {
        id: "abs",
        title: "Absolute Value",
        aliases: [],
        summary: "s",
        level: "middle",
        domain: "arithmetic",
      },
    ],
    edges: [],
    createId: () => "dist",
  });
  expect(planned.plan.nodes.some((node) => node.title === "Distance From Zero")).toBe(
    true,
  );
});
