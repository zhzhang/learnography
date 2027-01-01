import { describe, expect, test } from "bun:test";
import {
  fromStoredAnswer,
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

describe("fromStoredAnswer", () => {
  test("unwraps a stored formula and leaves a proof unchanged", () => {
    expect(fromStoredAnswer("formula", "$ a/b $")).toEqual({
      mode: "formula",
      text: "a/b",
    });
    expect(fromStoredAnswer("proof", "Let $x$.")).toEqual({
      mode: "proof",
      text: "Let $x$.",
    });
    expect(fromStoredAnswer("numeric", "9")).toEqual({
      mode: "proof",
      text: "9",
    });
  });
});

describe("toPreviewSource", () => {
  test("has nothing to compile for blank input in either mode", () => {
    expect(toPreviewSource("formula", "  ")).toBeNull();
    expect(toPreviewSource("proof", "\n")).toBeNull();
  });

  test("sets the proof page to the preview width", () => {
    expect(toPreviewSource("proof", "Let $x$.", 420)).toStartWith(
      "#set page(width: 420pt, height: auto, margin: 8pt); #set text(size: 18pt)\n",
    );
  });

  test("does not shrink the proof page below the minimum width", () => {
    expect(toPreviewSource("proof", "Let $x$.", 40)).toContain("width: 160pt");
  });

  test("leaves a formula page as wide as its content", () => {
    expect(toPreviewSource("formula", "a/b", 420)).toContain("width: auto");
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
