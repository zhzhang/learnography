import { expect, test } from "bun:test";
import { protectTypst } from "@/llm/typst-quotes";
import { validateRichText } from "@/llm/validate";

const ANSWER = `Since $H$ is complete, there is an $x in H$ with $x_n -> x$.
Let $a b + epsilon.alt$ and $x_(n+1)$, so $x = 3 + 5$. Also $op("dist")(x, M)$.`;

test.each([
  ["a relation", "You write $x in H$.", "You write `$x in H$`."],
  ["an arrow", "$x_n -> x$ holds", "`$x_n -> x$` holds"],
  ["other spacing", "$ x  in H $", "`$x in H$`"],
  ["a display formula", "$$x in H$$", "`$x in H$`"],
  [
    "a part of a formula",
    "the bound $epsilon.alt$",
    "the bound `$epsilon.alt$`",
  ],
  ["a script in parentheses", "$x_(n+1)$", "`$x_(n+1)$`"],
  ["a quoted name", '$op("dist")(x, M)$', '`$op("dist")(x, M)$`'],
  ["Typst the learner did not write", "$y in RR$", "`$y in RR$`"],
  [
    "several in one sentence",
    "From $x in H$ you need $x \\in M$, and $H$ is fine.",
    "From `$x in H$` you need $x \\in M$, and $H$ is fine.",
  ],
])("puts Typst in backticks: %s", (_name, text, expected) => {
  expect(protectTypst(text, ANSWER)).toBe(expected);
  expect(validateRichText(expected)).toEqual([]);
});

test.each([
  ["letters that look the same in both", "$H$, $x = 3 + 5$ and $x_n$"],
  ["LaTeX", "$x_n \\to x$ and $\\lVert x_n \\rVert \\le 1$"],
  ["a product of variables", "$ab = ba$ and $2xy$"],
  ["LaTeX text", "$x = 1 \\text{ in } H$"],
  ["Typst that is code already", "`$x in H$` and `x in H`"],
  ["an escaped dollar sign", "It costs \\$5 in Hull, or \\$6."],
  ["prose", "The limit lies in H."],
])("leaves the rest alone: %s", (_name, text) => {
  expect(protectTypst(text, ANSWER)).toBe(text);
});

test("does not match inside a longer name", () => {
  // "ab" is part of "abs" in the answer, but it is a LaTeX product here.
  expect(protectTypst("$ab$", "$abs(x)$")).toBe("$ab$");
});
