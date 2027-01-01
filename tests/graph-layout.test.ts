import { expect, test } from "bun:test";
import { layoutGraph } from "@/lib/graph-layout";

test("places each prerequisite above its dependents, without overlaps", () => {
  const nodes = ["hilbert", "inner", "complete", "vector"].map((id) => ({ id }));
  const edges = [
    { prerequisiteId: "inner", conceptId: "hilbert" },
    { prerequisiteId: "complete", conceptId: "hilbert" },
    { prerequisiteId: "vector", conceptId: "inner" },
    { prerequisiteId: "vector", conceptId: "hilbert" },
  ];
  const layout = layoutGraph(nodes, edges);
  const at = (id: string) => layout.nodes.find((node) => node.id === id)!;

  for (const { prerequisiteId, conceptId } of edges) {
    const above = at(prerequisiteId);
    expect(above.y + above.height).toBeLessThan(at(conceptId).y);
  }
  const [left, right] = [at("inner"), at("complete")].sort((a, b) => a.x - b.x);
  expect(left.x + left.width).toBeLessThan(right.x);

  // "vector" to "hilbert" passes the row between them, so its path has bends.
  expect(layout.edges[3].path).toMatch(/^M .* Q .* Q .* L /);
});
