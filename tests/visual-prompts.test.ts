import { expect, test } from "bun:test";
import { countWords } from "@/llm/tasks/shared";
import { VISUAL_FORMAT } from "@/llm/tasks/visuals";
import { validateRichText } from "@/llm/validate";

test("the example visual is valid JSON and passes as a card body", () => {
  const block = /```visual\n(.*)\n```/.exec(VISUAL_FORMAT)!;
  expect(JSON.parse(block[1])).toMatchObject({ kind: "wave-sum" });
  expect(validateRichText(`Before.\n\n${block[0]}\n\nAfter.`)).toEqual([]);
  // The word limit counts the block, so it must stay cheap.
  expect(countWords(block[0])).toBeLessThan(30);
});
