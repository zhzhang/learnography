import { describe, expect, test } from "bun:test";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import { svgPixelSize } from "@/components/TypstPreview";
import {
  insertSnippet,
  MATH_SNIPPETS,
  toPreviewSource,
  type MathInputMode,
} from "@/lib/typst-source";
import {
  FRACTION,
  INDUCTION,
  INNER_PRODUCT,
  INVALID,
} from "./typst-samples";

// The native build of the same Typst release that the browser runs.
const compiler = NodeCompiler.create();

function errorsIn(mode: MathInputMode, value: string): string[] {
  const source = toPreviewSource(mode, value, 480);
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

  test("a proof preview is as wide as the page it was given", () => {
    const source = toPreviewSource("proof", INDUCTION.value, 420);
    if (source === null) {
      throw new Error("nothing to compile");
    }
    const svg = compiler.svg({ mainFileContent: source });
    expect(svgPixelSize(svg)?.width).toBe(420);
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
