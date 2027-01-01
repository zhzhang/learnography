import { describe, expect, test } from "bun:test";
import {
  checkEdge,
  downstreamOf,
  type Edge,
  findConcept,
  normalizeName,
  planPrerequisites,
  prerequisiteLimit,
  toSlug,
} from "@/domain/graph";

const edge = (prerequisiteId: string, conceptId: string): Edge => ({
  prerequisiteId,
  conceptId,
});
const concept = (id: string, title: string, ...aliases: string[]) => ({
  id,
  title,
  aliases,
});
const named = (title: string, ...aliases: string[]) => ({ title, aliases });

describe("normalizeName", () => {
  test.each([
    ["Hilbert Space", "  hilbert\n SPACE "],
    ["Cauchy-Schwarz Inequality", "Cauchy–Schwarz inequality"],
    ["Poincaré Conjecture", "Poincare conjecture"],
    ["Bayes' Theorem", "Bayes’ theorem"],
    ["Lp Space", "$L^p$ space"],
    ["Basis (linear algebra)", "Basis, linear algebra"],
  ])("%j equals %j", (a, b) => {
    expect(normalizeName(a)).toBe(normalizeName(b));
  });

  test.each([
    ["C*-algebra", "C-algebra"],
    ["C++", "C"],
    ["σ-algebra", "Algebra"],
  ])("%j differs from %j", (a, b) => {
    expect(normalizeName(a)).not.toBe(normalizeName(b));
  });

  test("a name without letters or digits is empty", () => {
    expect(normalizeName(" -$ ")).toBe("");
  });

  test("the slug is the normalized title with hyphens", () => {
    expect(toSlug("Basis (linear algebra)")).toBe("basis-linear-algebra");
  });
});

describe("findConcept", () => {
  const inner = concept("inner", "Inner Product", "scalar product");
  const complete = concept("complete", "Complete Metric Space", "completeness");
  const concepts = [inner, complete];

  test.each([
    ["the same title", named("inner product"), inner],
    ["a title that is a known alias", named("Completeness"), complete],
    ["an alias that is a known title", named("Form", "Inner Product"), inner],
  ])("matches %s", (_name, proposal, expected) => {
    expect(findConcept(proposal, concepts)).toBe(expected);
  });

  test("does not match on a shared alias alone", () => {
    expect(findConcept(named("Dot Product", "scalar product"), concepts)).toBe(
      null,
    );
  });

  test("prefers a title over an earlier concept's alias", () => {
    const normal = concept("normal", "Normal");
    const other = concept("other", "Gaussian", "normal");
    expect(findConcept(named("Normal"), [other, normal])).toBe(normal);
  });
});

describe("checkEdge", () => {
  // a <- b <- c: c needs b, and b needs a.
  const edges = [edge("a", "b"), edge("b", "c")];

  test.each([
    ["a self-edge", edge("a", "a"), "self_edge"],
    ["a duplicate", edge("a", "b"), "duplicate"],
    ["a two-step cycle", edge("b", "a"), "cycle"],
    ["a longer cycle", edge("c", "a"), "cycle"],
  ] as const)("rejects %s", (_name, candidate, problem) => {
    expect(checkEdge(candidate, edges)).toBe(problem);
  });

  test("accepts a shortcut and a new concept", () => {
    expect(checkEdge(edge("a", "c"), edges)).toBe(null);
    expect(checkEdge(edge("new", "a"), edges)).toBe(null);
  });
});

test("downstreamOf finds everything that builds on a concept", () => {
  const edges = [edge("c", "d"), edge("a", "b"), edge("b", "c"), edge("x", "c")];
  expect([...downstreamOf("b", edges)].sort()).toEqual(["b", "c", "d"]);
  expect([...downstreamOf("d", edges)]).toEqual(["d"]);
});

describe("planPrerequisites", () => {
  const field = concept("field", "Field");
  const space = concept("space", "Vector Space", "linear space");
  const hilbert = concept("hilbert", "Hilbert Space");

  function plan(
    proposals: (string | ReturnType<typeof named>)[],
    edges: Edge[] = [],
  ) {
    let next = 0;
    return planPrerequisites({
      conceptId: "space",
      proposals: proposals.map((p) => ({
        existingConceptId: typeof p === "string" ? p : null,
        newConcept: typeof p === "string" ? null : p,
        reason: "r",
      })),
      concepts: [field, space, hilbert],
      edges,
      createId: () => `new-${next++}`,
    });
  }

  test("creates a new concept and its edge", () => {
    expect(plan([named("Group")])).toEqual({
      concepts: [{ id: "new-0", title: "Group", aliases: [] }],
      edges: [{ ...edge("new-0", "space"), reason: "r" }],
      rejected: [],
    });
  });

  test("reuses a concept by id and by name", () => {
    for (const proposal of ["field", named("field")]) {
      const result = plan([proposal]);
      expect(result.concepts).toEqual([]);
      expect(result.edges).toEqual([{ ...edge("field", "space"), reason: "r" }]);
    }
  });

  test("creates one concept for two names of it in the same list", () => {
    const result = plan([named("Abelian Group"), named("abelian group")]);
    expect(result.concepts).toHaveLength(1);
    expect(result.edges).toHaveLength(1);
    expect(result.rejected).toEqual([
      { name: "Abelian Group", problem: "duplicate" },
    ]);
  });

  test.each([
    ["the concept itself under an alias", named("Linear Space"), "self_edge"],
    ["a concept that depends on it", "hilbert", "cycle"],
    ["an unknown id", "missing", "unknown_concept"],
    ["a title without letters", named("--"), "unusable_title"],
  ])("skips %s and keeps the rest", (_name, proposal, problem) => {
    const result = plan([proposal, "field"], [edge("space", "hilbert")]);
    expect(result.rejected.map((r) => r.problem)).toEqual([problem as never]);
    expect(result.concepts).toEqual([]);
    expect(result.edges).toHaveLength(1);
  });
});

test("prerequisiteLimit shares what is left of the 12 concepts", () => {
  expect(prerequisiteLimit(5, 4, 3)).toBe(2);
  expect(prerequisiteLimit(1, 2, 3)).toBe(3);
  expect(prerequisiteLimit(11, 3, 3)).toBe(1);
  expect(prerequisiteLimit(12, 1, 3)).toBe(0);
});
