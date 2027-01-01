import { describe, expect, test } from "bun:test";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import {
  FRACTION,
  INDUCTION,
  INNER_PRODUCT,
  INVALID,
} from "@/app/_spike/samples";
import {
  insertSnippet,
  MATH_SNIPPETS,
  toPreviewSource,
  type MathInputMode,
} from "@/lib/typst-source";

// The native build of the same Typst release that the browser runs.
const compiler = NodeCompiler.create();

function errorsIn(mode: MathInputMode, value: string): string[] {
  const source = toPreviewSource(mode, value);
  if (source === null) {
    throw new Error("nothing to compile");
  }
  const result = compiler.compile({ mainFileContent: source });
  return (result.takeError()?.shortDiagnostics ?? []).map(
    (diagnostic: { message: string }) => diagnostic.message,
  );
}

describe("samples", () => {
  test.each([FRACTION, INNER_PRODUCT, INDUCTION])("$label compiles", (sample) => {
    expect(errorsIn(sample.mode, sample.value)).toEqual([]);
  });

  test("invalid input reports an error", () => {
    expect(errorsIn(INVALID.mode, INVALID.value)).toEqual([
      "unclosed delimiter",
    ]);
  });
});

describe("symbol palette", () => {
  test.each(MATH_SNIPPETS)("$id compiles in both modes", (snippet) => {
    for (const mode of ["formula", "proof"] as const) {
      const { value } = insertSnippet("", 0, 0, snippet, mode);
      expect(errorsIn(mode, value)).toEqual([]);
    }
  });
});
