import katex from "katex";

export type Formula = { tex: string; display: boolean };
/** With its place in the text, including the delimiters. */
type PlacedFormula = Formula & { start: number; end: number };

// Newline is allowed in text. Tab and carriage return are not, because "\times"
// and "\rho" turn into them when a model does not escape the backslash.
const CONTROL_CHARACTER = /[\u0000-\u0009\u000b-\u001f\u007f]/;

// "\nabla" and similar commands turn into a newline and the rest of the name.
const BROKEN_N_COMMAND = /\n(abla|eq|eg|otin|ot|mid|leq|geq)\b/;

export function extractFormulas(markdown: string): {
  formulas: Formula[];
  issues: string[];
} {
  const { formulas, issues } = locateFormulas(markdown);
  return {
    formulas: formulas.map(({ tex, display }) => ({ tex, display })),
    issues,
  };
}

/** Finds the `$...$` and `$$...$$` formulas in Markdown, outside code. */
export function locateFormulas(markdown: string): {
  formulas: PlacedFormula[];
  issues: string[];
} {
  const formulas: PlacedFormula[] = [];
  const issues: string[] = [];
  let i = 0;

  while (i < markdown.length) {
    const char = markdown[i];

    if (char === "\\") {
      const next = markdown[i + 1];
      if (next === "(" || next === "[") {
        issues.push(`use $...$ or $$...$$ instead of \\${next}`);
      }
      i += 2;
      continue;
    }

    if (char === "`") {
      const fence = /^`+/.exec(markdown.slice(i))![0];
      const end = findCodeEnd(markdown, i + fence.length, fence.length);
      i = end ?? i + fence.length;
      continue;
    }

    if (char === "$") {
      const delimiter = markdown.startsWith("$$", i) ? "$$" : "$";
      const start = i + delimiter.length;
      const end = findUnescaped(markdown, delimiter, start);
      if (end === null) {
        issues.push(`a formula that starts with ${delimiter} is not closed`);
        break;
      }
      formulas.push({
        tex: markdown.slice(start, end),
        display: delimiter === "$$",
        start: i,
        end: end + delimiter.length,
      });
      i = end + delimiter.length;
      continue;
    }

    i += 1;
  }
  return { formulas, issues };
}

/** The index after the next run of exactly `length` backticks. */
function findCodeEnd(
  text: string,
  from: number,
  length: number,
): number | null {
  for (const match of text.slice(from).matchAll(/`+/g)) {
    if (match[0].length === length) {
      return from + match.index + length;
    }
  }
  return null;
}

function findUnescaped(
  text: string,
  delimiter: string,
  from: number,
): number | null {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === "\\") {
      i += 1;
    } else if (text.startsWith(delimiter, i)) {
      return i;
    }
  }
  return null;
}

function validateFormula({ tex, display }: Formula): string[] {
  if (!tex.trim()) {
    return ["a formula is empty"];
  }
  if (display ? BROKEN_N_COMMAND.test(tex) : tex.includes("\n")) {
    return [
      `the formula ${JSON.stringify(tex)} contains a line break, possibly from an unescaped backslash`,
    ];
  }
  try {
    katex.renderToString(tex, {
      displayMode: display,
      throwOnError: true,
      strict: false,
    });
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

/** Returns one message per problem in a Markdown string with LaTeX math. */
export function validateRichText(markdown: string): string[] {
  const control = CONTROL_CHARACTER.exec(markdown);
  if (control) {
    const around = markdown.slice(
      Math.max(0, control.index - 10),
      control.index + 15,
    );
    return [
      `contains a control character near ${JSON.stringify(around)}. Escape each backslash in JSON as \\\\`,
    ];
  }
  const { formulas, issues } = extractFormulas(markdown);
  return [...issues, ...formulas.flatMap(validateFormula)];
}

/**
 * Validates every string in a task's output, at any depth. Fields named in
 * `verbatim` are skipped, because they are not Markdown.
 */
export function validateOutput(
  value: unknown,
  path = "",
  verbatim: string[] = [],
): string[] {
  if (typeof value === "string") {
    return validateRichText(value).map((issue) => `${path}: ${issue}`);
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => 
      validateOutput(item, `${path}[${i}]`, verbatim),
    );
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) =>
      verbatim.includes(key)
        ? []
        : validateOutput(item, path ? `${path}.${key}` : key, verbatim),
    );
  }
  return [];
}
