import { z } from "zod";
import type { Role } from "../registry";
import { defineTask, FORMAT_RULES } from "./shared";

/** A small call that `bun run llm:check` makes once per role. */
export function checkRole(role: Role) {
  return defineTask({
    role,
    input: z.object({}),
    output: z.object({
      product: z.int(),
      formula: z.string().describe("A formula in $...$."),
    }),
    instructions: `You answer a short connection test.\n\n${FORMAT_RULES}`,
    prompt: () =>
      "Set product to 6 times 7. Set formula to the fraction one half, written with \\frac.",
    // \frac also shows that JSON escaping keeps LaTeX commands intact.
    check: ({ product, formula }) => [
      ...(product === 42 ? [] : ["product: must be 42"]),
      ...(formula.includes("\\frac") ? [] : ["formula: must use \\frac"]),
    ],
  });
}
