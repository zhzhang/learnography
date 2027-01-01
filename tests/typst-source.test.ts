import { describe, expect, test } from "bun:test";
import {
  insertSnippet,
  toPreviewSource,
  toTypstSource,
} from "@/lib/typst-source";

const alpha = { id: "alpha", label: "α", formula: "alpha" };

describe("toTypstSource", () => {
  test("wraps a formula and leaves a proof unchanged", () => {
    expect(toTypstSource("formula", "  a/b ")).toBe("$ a/b $");
    expect(toTypstSource("proof", "Let $x$.\n")).toBe("Let $x$.\n");
  });
});

describe("toPreviewSource", () => {
  test("has nothing to compile for blank input in either mode", () => {
    expect(toPreviewSource("formula", "  ")).toBeNull();
    expect(toPreviewSource("proof", "\n")).toBeNull();
  });
});

describe("insertSnippet", () => {
  test("separates the snippet from adjacent names", () => {
    expect(insertSnippet("xy", 1, 1, alpha, "formula")).toEqual({
      value: "x alpha y",
      cursor: 8,
    });
  });

  test("replaces the selection", () => {
    expect(insertSnippet("a + b", 4, 5, alpha, "formula").value).toBe(
      "a + alpha",
    );
  });

  test("adds delimiters in a proof only outside math", () => {
    expect(insertSnippet("Let ", 4, 4, alpha, "proof").value).toBe(
      "Let $alpha$",
    );
    expect(insertSnippet("Let $x + $", 9, 9, alpha, "proof").value).toBe(
      "Let $x + alpha$",
    );
    expect(insertSnippet("Costs \\$5: ", 11, 11, alpha, "proof").value).toBe(
      "Costs \\$5: $alpha$",
    );
  });
});
