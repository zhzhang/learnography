import { locateFormulas } from "./validate";

// What Typst and LaTeX both read in the same way: single letters, numbers, and
// scripts of one character. "x_10" and "x_(n+1)" mean different things in them.
const SAME_IN_BOTH =
  /^(?:[\s\d.,;:+\-=()[\]|'!]|[a-zA-Z](?![a-zA-Z])|[_^][a-zA-Z\d](?![a-zA-Z\d.]))*$/;

// Typst that LaTeX shows as loose letters or symbols. Short names that can also
// be a product of variables, such as "pi" or "in" alone, need a space around them.
const TYPST_ONLY =
  /->|=>|<=|>=|!=|[_^]\(|(?:^|[^\\a-zA-Z])(?:(?:frac|sqrt|abs|norm|sum|product|integral|lim|sup|inf|max|min|floor|ceil|cal|bb|overline|hat|vec|mat|cases|arrow|chevron|angle|subset|supset|plus|times|dot|eq|lt|gt|forall|exists|infinity|partial|nabla|emptyset|alpha|beta|gamma|delta|epsilon|lambda|sigma|omega|theta|phi|psi|RR|CC|QQ|ZZ|NN)(?![a-zA-Z])|(?<=\s)(?:in|and|or|union|sect)(?=\s))/;

const squeeze = (text: string) => text.replace(/\s+/g, " ").trim();
const isWordCharacter = (char: string | undefined) =>
  char !== undefined && /[a-zA-Z\d]/.test(char);

/** Whether the learner typed this inside a formula, as whole words. */
function isQuoted(formula: string, learnerFormulas: string[]): boolean {
  return learnerFormulas.some((source) => {
    const start = source.indexOf(formula);
    return (
      start >= 0 &&
      !(isWordCharacter(formula[0]) && isWordCharacter(source[start - 1])) &&
      !(
        isWordCharacter(formula.at(-1)) &&
        isWordCharacter(source[start + formula.length])
      )
    );
  });
}

/**
 * Puts the learner's raw Typst in backticks. A grader often quotes "$x in H$"
 * as it is, and KaTeX would show it as "xinH". Formulas that look the same in
 * both languages stay formulas.
 */
export function protectTypst(markdown: string, answer: string): string {
  const learnerFormulas = locateFormulas(answer).formulas.map(({ tex }) =>
    squeeze(tex),
  );
  let result = "";
  let position = 0;
  for (const { tex, start, end } of locateFormulas(markdown).formulas) {
    const formula = squeeze(tex);
    const isTypst =
      !SAME_IN_BOTH.test(formula) &&
      (isQuoted(formula, learnerFormulas) ||
        (!formula.includes("\\") && TYPST_ONLY.test(formula)));
    result += markdown.slice(position, start);
    if (isTypst) {
      const fence = formula.includes("`") ? "``" : "`";
      result += `${fence}$${formula}$${fence}`;
    } else {
      result += markdown.slice(start, end);
    }
    position = end;
  }
  return result + markdown.slice(position);
}
