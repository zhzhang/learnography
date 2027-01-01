import { z } from "zod";

export const VISUAL_KINDS = [
  "function-plot",
  "polar-plot",
  "wave-sum",
  "vector-plot",
  "sequence-plot",
  "chart",
] as const;
export type VisualKind = (typeof VISUAL_KINDS)[number];

const finite = z.number().finite();
const range = z.tuple([finite, finite]);
const param = z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/),
  min: finite,
  max: finite,
  value: finite,
});
const common = {
  title: z.string(),
  alt: z.string(),
};

export const functionPlot = z.object({
  kind: z.literal("function-plot"),
  ...common,
  curves: z
    .array(z.object({ label: z.string(), expr: z.string() }))
    .min(1)
    .max(4),
  x: range,
  params: z.array(param).max(2),
});
export type FunctionPlot = z.infer<typeof functionPlot>;

export const polarPlot = z.object({
  kind: z.literal("polar-plot"),
  ...common,
  r: z.string(),
  t: range,
  params: z.array(param).max(2),
});
export type PolarPlot = z.infer<typeof polarPlot>;

export const waveSum = z.object({
  kind: z.literal("wave-sum"),
  ...common,
  waves: z
    .array(
      z.object({
        amplitude: finite,
        frequency: finite,
        phase: finite,
      }),
    )
    .min(1)
    .max(8),
  t: range,
});
export type WaveSum = z.infer<typeof waveSum>;

export const vectorPlot = z.object({
  kind: z.literal("vector-plot"),
  ...common,
  vectors: z
    .array(z.object({ label: z.string(), to: z.tuple([finite, finite]) }))
    .min(1)
    .max(4),
  show: z.enum(["components", "sum", "projection"]),
});
export type VectorPlot = z.infer<typeof vectorPlot>;

export const sequencePlot = z.object({
  kind: z.literal("sequence-plot"),
  ...common,
  term: z.string(),
  n: range,
  limit: finite.nullable(),
});
export type SequencePlot = z.infer<typeof sequencePlot>;

export const chart = z.object({
  kind: z.literal("chart"),
  ...common,
  type: z.enum(["bar", "line", "scatter"]),
  points: z.array(z.tuple([finite, finite])).min(1),
  xLabel: z.string(),
  yLabel: z.string(),
});
export type Chart = z.infer<typeof chart>;

export const lessonVisual = z.discriminatedUnion("kind", [
  functionPlot,
  polarPlot,
  waveSum,
  vectorPlot,
  sequencePlot,
  chart,
]);
export type LessonVisual = z.infer<typeof lessonVisual>;

const FENCE = /```visual\n([\s\S]*?)\n```/g;

export type VisualBlock = {
  raw: string;
  json: string;
  visual: LessonVisual | null;
  issues: string[];
};

/** Finds every fenced `visual` block in Markdown. */
export function findVisualBlocks(markdown: string): VisualBlock[] {
  return [...markdown.matchAll(FENCE)].map((match) => {
    const json = match[1];
    const parsed = parseVisualJson(json);
    return { raw: match[0], json, visual: parsed.visual, issues: parsed.issues };
  });
}

export function parseVisualJson(json: string): {
  visual: LessonVisual | null;
  issues: string[];
} {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { visual: null, issues: ["the visual block is not valid JSON"] };
  }
  const parsed = lessonVisual.safeParse(value);
  if (!parsed.success) {
    return {
      visual: null,
      issues: parsed.error.issues.map(
        (issue) => `${issue.path.join(".") || "visual"}: ${issue.message}`,
      ),
    };
  }
  const issues = checkVisual(parsed.data);
  return { visual: issues.length === 0 ? parsed.data : parsed.data, issues };
}

function checkRange(label: string, [min, max]: [number, number]): string[] {
  return min < max ? [] : [`${label}: min must be less than max`];
}

function checkVisual(visual: LessonVisual): string[] {
  const issues: string[] = [];
  if (visual.kind === "function-plot") {
    issues.push(...checkRange("x", visual.x));
    for (const [i, item] of visual.params.entries()) {
      issues.push(...checkRange(`params[${i}]`, [item.min, item.max]));
    }
    const names = ["x", ...visual.params.map(({ name }) => name)];
    for (const [i, curve] of visual.curves.entries()) {
      issues.push(
        ...checkExpression(curve.expr, names).map(
          (issue) => `curves[${i}].expr: ${issue}`,
        ),
      );
    }
  }
  if (visual.kind === "polar-plot") {
    issues.push(...checkRange("t", visual.t));
    for (const [i, item] of visual.params.entries()) {
      issues.push(...checkRange(`params[${i}]`, [item.min, item.max]));
    }
    issues.push(
      ...checkExpression(visual.r, [
        "t",
        ...visual.params.map(({ name }) => name),
      ]).map((issue) => `r: ${issue}`),
    );
  }
  if (visual.kind === "wave-sum") {
    issues.push(...checkRange("t", visual.t));
  }
  if (visual.kind === "sequence-plot") {
    issues.push(...checkRange("n", visual.n));
    issues.push(
      ...checkExpression(visual.term, ["n"]).map((issue) => `term: ${issue}`),
    );
  }
  return issues;
}

/** Checks the visuals of one lesson: counts, placement and JSON. */
export function checkLessonVisuals(lesson: {
  hook: string;
  cards: { body: string }[];
  recap: string;
}): string[] {
  const issues: string[] = [];
  if (findVisualBlocks(lesson.hook).length > 0) {
    issues.push("hook: a visual belongs in a card, not in the hook");
  }
  if (findVisualBlocks(lesson.recap).length > 0) {
    issues.push("recap: a visual belongs in a card, not in the recap");
  }
  let total = 0;
  for (const [i, card] of lesson.cards.entries()) {
    const blocks = findVisualBlocks(card.body);
    total += blocks.length;
    if (blocks.length > 1) {
      issues.push(`cards[${i}]: a card may hold at most one visual`);
    }
    for (const block of blocks) {
      issues.push(...block.issues.map((issue) => `cards[${i}]: ${issue}`));
    }
  }
  if (total > 2) {
    issues.push("a lesson may hold at most two visuals");
  }
  return issues;
}

export function checkBodyVisuals(body: string, path: string): string[] {
  return findVisualBlocks(body).flatMap((block) =>
    block.issues.map((issue) => `${path}: ${issue}`),
  );
}

type Token =
  | { kind: "number"; value: number }
  | { kind: "name"; value: string }
  | { kind: "op"; value: string };

const FUNCTIONS = new Set(["sin", "cos", "tan", "exp", "log", "sqrt", "abs"]);

function tokenize(source: string): Token[] | string {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    if (char === " " || char === "\t") {
      i += 1;
      continue;
    }
    if ("+-*/^(),".includes(char)) {
      tokens.push({ kind: "op", value: char });
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(i));
      if (!match) {
        return `cannot read a number at ${i}`;
      }
      tokens.push({ kind: "number", value: Number(match[0]) });
      i += match[0].length;
      continue;
    }
    if (/[A-Za-z]/.test(char)) {
      const match = /^[A-Za-z][A-Za-z0-9]*/.exec(source.slice(i))!;
      tokens.push({ kind: "name", value: match[0] });
      i += match[0].length;
      continue;
    }
    return `unexpected character ${JSON.stringify(char)}`;
  }
  return tokens;
}

class Parser {
  private i = 0;
  constructor(
    private readonly tokens: Token[],
    private readonly names: Set<string>,
  ) {}

  parse(): string | null {
    const error = this.expression();
    if (error) {
      return error;
    }
    return this.i === this.tokens.length ? null : "unexpected extra input";
  }

  private peek(): Token | undefined {
    return this.tokens[this.i];
  }

  private take(): Token | undefined {
    return this.tokens[this.i++];
  }

  private expression(): string | null {
    let error = this.term();
    while (!error && this.isOp("+-")) {
      this.take();
      error = this.term();
    }
    return error;
  }

  private isOp(chars: string): boolean {
    const token = this.peek();
    return token?.kind === "op" && chars.includes(token.value);
  }

  private term(): string | null {
    let error = this.power();
    while (!error && this.isOp("*/")) {
      this.take();
      error = this.power();
    }
    return error;
  }

  private power(): string | null {
    const error = this.unary();
    if (error) {
      return error;
    }
    if (this.peek()?.kind === "op" && this.peek()!.value === "^") {
      this.take();
      return this.power();
    }
    return null;
  }

  private unary(): string | null {
    if (this.peek()?.kind === "op" && this.peek()!.value === "-") {
      this.take();
      return this.unary();
    }
    return this.primary();
  }

  private primary(): string | null {
    const token = this.take();
    if (!token) {
      return "the expression ended too soon";
    }
    if (token.kind === "number") {
      return null;
    }
    if (token.kind === "name") {
      if (token.value === "pi" || token.value === "e") {
        return null;
      }
      if (FUNCTIONS.has(token.value)) {
        if (!(this.peek()?.kind === "op" && this.peek()!.value === "(")) {
          return `${token.value} needs parentheses`;
        }
        this.take();
        const error = this.expression();
        if (error) {
          return error;
        }
        if (!(this.peek()?.kind === "op" && this.peek()!.value === ")")) {
          return `${token.value} is not closed`;
        }
        this.take();
        return null;
      }
      return this.names.has(token.value) ? null : `unknown name ${token.value}`;
    }
    if (token.value === "(") {
      const error = this.expression();
      if (error) {
        return error;
      }
      if (!(this.peek()?.kind === "op" && this.peek()!.value === ")")) {
        return "a parenthesis is not closed";
      }
      this.take();
      return null;
    }
    return `unexpected ${token.value}`;
  }
}

export function checkExpression(source: string, names: string[]): string[] {
  const tokens = tokenize(source);
  if (typeof tokens === "string") {
    return [tokens];
  }
  const error = new Parser(tokens, new Set(names)).parse();
  return error ? [error] : [];
}

/** Evaluates a checked expression. Unknown names read as 0. */
export function evaluateExpression(
  source: string,
  values: Record<string, number>,
): number {
  const tokens = tokenize(source);
  if (typeof tokens === "string") {
    return Number.NaN;
  }
  let i = 0;
  const peek = () => tokens[i];
  const take = () => tokens[i++];
  const opValue = (token: Token | undefined) =>
    token?.kind === "op" ? token.value : "";

  const expression = (): number => {
    let value = term();
    while ("+-".includes(opValue(peek())) && opValue(peek()) !== "") {
      const op = opValue(take());
      const right = term();
      value = op === "+" ? value + right : value - right;
    }
    return value;
  };
  const term = (): number => {
    let value = power();
    while ("*/".includes(opValue(peek())) && opValue(peek()) !== "") {
      const op = opValue(take());
      const right = power();
      value = op === "*" ? value * right : value / right;
    }
    return value;
  };
  const power = (): number => {
    const value = unary();
    if (opValue(peek()) === "^") {
      take();
      return value ** power();
    }
    return value;
  };
  const unary = (): number => {
    if (opValue(peek()) === "-") {
      take();
      return -unary();
    }
    return primary();
  };
  const primary = (): number => {
    const token = take();
    if (!token) {
      return Number.NaN;
    }
    if (token.kind === "number") {
      return token.value;
    }
    if (token.kind === "name") {
      if (token.value === "pi") {
        return Math.PI;
      }
      if (token.value === "e") {
        return Math.E;
      }
      if (FUNCTIONS.has(token.value)) {
        take();
        const arg = expression();
        take();
        switch (token.value) {
          case "sin":
            return Math.sin(arg);
          case "cos":
            return Math.cos(arg);
          case "tan":
            return Math.tan(arg);
          case "exp":
            return Math.exp(arg);
          case "log":
            return Math.log(arg);
          case "sqrt":
            return Math.sqrt(arg);
          default:
            return Math.abs(arg);
        }
      }
      return values[token.value] ?? 0;
    }
    if (token.value === "(") {
      const value = expression();
      take();
      return value;
    }
    return Number.NaN;
  };

  return expression();
}

export function sampleRange(
  [min, max]: [number, number],
  count: number,
): number[] {
  if (count <= 1) {
    return [min];
  }
  return Array.from(
    { length: count },
    (_, i) => min + ((max - min) * i) / (count - 1),
  );
}

export function waveValue(
  wave: { amplitude: number; frequency: number; phase: number },
  t: number,
): number {
  return wave.amplitude * Math.cos(2 * Math.PI * wave.frequency * t + wave.phase);
}
