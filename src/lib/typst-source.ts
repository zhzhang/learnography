export type MathInputMode = "formula" | "proof";

export type MathSnippet = {
  id: string;
  label: string;
  /** Math-mode Typst, without the surrounding `$`. */
  formula: string;
};

export const MATH_SNIPPETS: MathSnippet[] = [
  { id: "frac", label: "a/b", formula: "frac(a, b)" },
  { id: "sum", label: "∑", formula: "sum_(k=1)^n" },
  { id: "prod", label: "∏", formula: "product_(k=1)^n" },
  { id: "int", label: "∫", formula: "integral_a^b" },
  { id: "sqrt", label: "√", formula: "sqrt(x)" },
  { id: "inner", label: "⟨·,·⟩", formula: "chevron.l u, v chevron.r" },
  { id: "norm", label: "‖·‖", formula: "norm(x)" },
  { id: "abs", label: "|·|", formula: "abs(x)" },
  { id: "partial", label: "∂", formula: "partial" },
  { id: "nabla", label: "∇", formula: "nabla" },
  { id: "infty", label: "∞", formula: "infinity" },
  { id: "forall", label: "∀", formula: "forall" },
  { id: "exists", label: "∃", formula: "exists" },
  { id: "in", label: "∈", formula: "in" },
  { id: "subset", label: "⊆", formula: "subset.eq" },
  { id: "to", label: "→", formula: "arrow.r" },
  { id: "implies", label: "⇒", formula: "arrow.r.double" },
  { id: "neq", label: "≠", formula: "eq.not" },
  { id: "pm", label: "±", formula: "plus.minus" },
  { id: "cdot", label: "·", formula: "dot.op" },
  { id: "times", label: "×", formula: "times" },
  { id: "RR", label: "ℝ", formula: "RR" },
  { id: "NN", label: "ℕ", formula: "NN" },
  { id: "ZZ", label: "ℤ", formula: "ZZ" },
  { id: "QQ", label: "ℚ", formula: "QQ" },
  { id: "CC", label: "ℂ", formula: "CC" },
  { id: "calH", label: "ℋ", formula: "cal(H)" },
  { id: "lim", label: "lim", formula: "lim_(x -> 0)" },
  { id: "epsilon", label: "ε", formula: "epsilon" },
  { id: "delta", label: "δ", formula: "delta" },
  { id: "lambda", label: "λ", formula: "lambda" },
];

/** The Typst source that is submitted and graded. */
export function toTypstSource(mode: MathInputMode, value: string): string {
  return mode === "formula" ? `$ ${value.trim()} $` : value;
}

const WRAPPED_FORMULA = /^\$ ([\s\S]*) \$$/;

/** Puts a stored answer back into the editor. */
export function fromStoredAnswer(
  kind: "numeric" | "formula" | "short_answer" | "proof" | "multiple_choice",
  answer: string,
): { mode: MathInputMode; text: string } {
  if (kind === "numeric" || kind === "multiple_choice") {
    return { mode: "proof", text: answer };
  }
  const wrapped = WRAPPED_FORMULA.exec(answer);
  if (wrapped && !wrapped[1].includes("\n")) {
    return { mode: "formula", text: wrapped[1] };
  }
  return { mode: "proof", text: answer };
}

/** Used when the preview box has not been measured yet. */
export const DEFAULT_PROOF_WIDTH_PX = 700;
/** Narrower than this, a proof would wrap into an unreadable column. */
export const MIN_PROOF_WIDTH_PX = 160;

// One line, so that compiler line numbers are off by exactly PREAMBLE_LINES.
// typst.ts writes page points as SVG pixels, so 18pt text is 18px on screen
// when the image is shown at its own size, matching the lesson body. The proof
// page matches the preview box so the text wraps there instead of shrinking.
function previewPreamble(mode: MathInputMode, widthPx: number): string {
  if (mode === "formula") {
    return "#set page(width: auto, height: auto, margin: 8pt); #set text(size: 18pt)";
  }
  const width = Math.max(MIN_PROOF_WIDTH_PX, Math.round(widthPx));
  return `#set page(width: ${width}pt, height: auto, margin: 8pt); #set text(size: 18pt)`;
}
export const PREAMBLE_LINES = 1;

/** The source with page setup, or null when there is nothing to compile. */
export function toPreviewSource(
  mode: MathInputMode,
  value: string,
  widthPx: number = DEFAULT_PROOF_WIDTH_PX,
): string | null {
  if (!value.trim()) {
    return null;
  }
  return `${previewPreamble(mode, widthPx)}\n${toTypstSource(mode, value)}`;
}

function isInsideMath(before: string): boolean {
  const delimiters = before.replace(/\\[\s\S]/g, "").match(/\$/g);
  return (delimiters?.length ?? 0) % 2 === 1;
}

/** Replaces the selection with a snippet and returns the new cursor position. */
export function insertSnippet(
  value: string,
  start: number,
  end: number,
  snippet: MathSnippet,
  mode: MathInputMode,
): { value: string; cursor: number } {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const inMath = mode === "formula" || isInsideMath(before);
  const text = inMath ? snippet.formula : `$${snippet.formula}$`;

  // Typst reads adjacent letters as one name: "x" + "alpha" would be "xalpha".
  const left = /[\p{L}\p{N}.]$/u.test(before) ? " " : "";
  const right = /^[\p{L}\p{N}.(]/u.test(after) ? " " : "";
  const inserted = `${left}${text}${right}`;

  return {
    value: `${before}${inserted}${after}`,
    cursor: start + inserted.length,
  };
}
