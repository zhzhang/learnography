import type { z } from "zod";
import { MissingFixtureError } from "../llm/fixtures";
import { LlmOutputError } from "../llm/run";
import { InputError } from "./exercises";

export type ActionResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

/**
 * Logs an error and returns a message for the browser. Other messages stay on
 * the server, because they can quote an answer key.
 */
export function explainError(task: string, error: unknown): string {
  if (error instanceof InputError) {
    return error.message;
  }
  console.error(`Could not ${task}:`, error);
  if (error instanceof MissingFixtureError) {
    return error.message;
  }
  if (error instanceof LlmOutputError) {
    return "The model gave an unusable answer twice. Try again.";
  }
  if (isTimeout(error)) {
    return "The model did not answer in time. Try again.";
  }
  return "Something went wrong. The server log has the details. Try again.";
}

function isTimeout(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.message.includes("timed out"))
  );
}

/** Checks the input of a Server Action and turns errors into a message. */
export async function runAction<Input, Value>(
  task: string,
  schema: z.ZodType<Input>,
  input: unknown,
  action: (input: Input) => Promise<Value>,
): Promise<ActionResult<Value>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "That request is not valid. Reload the page." };
  }
  try {
    return { ok: true, value: await action(parsed.data) };
  } catch (error) {
    return { ok: false, error: explainError(task, error) };
  }
}
