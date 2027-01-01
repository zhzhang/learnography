import { describe, expect, test } from "bun:test";
import {
  extractFormulas,
  validateOutput,
  validateRichText,
} from "@/llm/validate";

describe("extractFormulas", () => {
  test("finds inline and display math", () => {
    expect(extractFormulas("Let $x$ and $$y^2$$.")).toEqual({
      formulas: [
        { tex: "x", display: false },
        { tex: "y^2", display: true },
      ],
      issues: [],
    });
  });

  test("skips code and escaped dollar signs", () => {
    expect(
      extractFormulas("`$ frac(a, b) $` costs \\$5\n```\n$ #x $\n```"),
    ).toEqual({ formulas: [], issues: [] });
  });

  test("keeps an escaped dollar sign inside a formula", () => {
    expect(extractFormulas("$a \\$ b$").formulas).toEqual([
      { tex: "a \\$ b", display: false },
    ]);
  });
});

describe("validateRichText", () => {
  test.each([
    "$\\frac{1}{2}$ and $$\\langle u, v \\rangle = \\overline{\\langle v, u \\rangle}$$",
    "$$\n\\nabla f = 0\n$$",
    "Two\n\nparagraphs without math.",
  ])("accepts %j", (text) => {
    expect(validateRichText(text)).toEqual([]);
  });

  test.each([
    ["\\frac as a form feed", JSON.parse('"$\\frac{1}{2}$"')],
    ["\\beta as a backspace", JSON.parse('"$\\beta$"')],
    ["\\times as a tab", JSON.parse('"$a \\times b$"')],
    ["\\rho as a carriage return", JSON.parse('"$\\rho$"')],
    ["\\nabla as a line break, inline", JSON.parse('"$\\nabla f$"')],
    ["\\nabla as a line break, display", JSON.parse('"$$\\nabla f$$"')],
    ["an unclosed formula", "Let $x be real."],
    ["an unknown command", "$\\notacommand{x}$"],
    ["an unbalanced brace", "$\\frac{1}{2$"],
    ["an empty formula", "$ $"],
    ["other delimiters", "\\(x\\)"],
  ])("rejects %s", (_name, text) => {
    expect(validateRichText(text)).not.toEqual([]);
  });
});

test("validateOutput names the field with the problem", () => {
  const issues = validateOutput({
    cards: [{ body: "$x$" }, { body: "$\\frac{$" }],
    count: 2,
    next: null,
  });
  expect(issues).toHaveLength(1);
  expect(issues[0]).toStartWith("cards[1].body: ");
});

test("validateOutput skips verbatim fields at any depth", () => {
  const output = { items: [{ quote: "$a$ costs $5", note: "$x$" }] };
  expect(validateOutput(output)).toHaveLength(1);
  expect(validateOutput(output, "", ["quote"])).toEqual([]);
});
