import { expect, test } from "bun:test";
import {
  checkExpression,
  checkLessonVisuals,
  evaluateExpression,
  parseVisualJson,
  waveValue,
} from "@/domain/visual";
import { VISUAL_FORMAT } from "@/llm/tasks/visuals";

test("the example visual in the prompt parses and draws", () => {
  const block = /```visual\n(.*)\n```/.exec(VISUAL_FORMAT)!;
  const parsed = parseVisualJson(block[1]);
  expect(parsed.issues).toEqual([]);
  expect(parsed.visual?.kind).toBe("wave-sum");
  expect(waveValue({ amplitude: 1, frequency: 1, phase: 0 }, 0)).toBe(1);
});

test("expressions are parsed without eval", () => {
  expect(checkExpression("a*sin(2*x)+1", ["x", "a"])).toEqual([]);
  expect(evaluateExpression("abs(-3)+pi", {})).toBeCloseTo(3 + Math.PI);
  expect(checkExpression("alert(1)", ["x"]).length).toBeGreaterThan(0);
});

test("a lesson rejects a visual in the hook and invalid JSON", () => {
  expect(
    checkLessonVisuals({
      hook: "```visual\n{}\n```",
      cards: [{ body: "Just text." }],
      recap: "Done.",
    }).length,
  ).toBeGreaterThan(0);
  expect(parseVisualJson("{").issues.length).toBeGreaterThan(0);
});
