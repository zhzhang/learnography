import {
  type FinishReason,
  generateText,
  type LanguageModel,
  type LanguageModelUsage,
  type ModelMessage,
  NoObjectGeneratedError,
  Output,
} from "ai";
import { ZodError } from "zod";
import { insertLlmCall, type LlmCallRecord } from "../db/queries/llm-calls";
import { fixtures } from "./fixtures";
import { getModel, getReasoning, type Reasoning } from "./registry";
import { type TaskInput, type TaskName, type TaskOutput, tasks } from "./tasks";
import type { TaskDefinition } from "./tasks/shared";
import { validateOutput } from "./validate";

const MAX_CALLS = 2;

/**
 * A live call that never answers used to leave the tutor on "Asking…". The
 * slowest call that was measured took 283 seconds, so a healthy one stays below
 * this. Lesson generation already treats 6 minutes without progress as a stall.
 */
export const LLM_CALL_TIMEOUT_MS = 6 * 60_000;

export class LlmOutputError extends Error {
  constructor(
    readonly task: TaskName,
    readonly model: string,
    readonly issues: string[],
  ) {
    super(`${task} (${model}) returned unusable output: ${issues.join("; ")}`);
    this.name = "LlmOutputError";
  }
}

/** The caller stopped the task before its retry. */
export class TaskStoppedError extends Error {
  constructor(task: TaskName) {
    super(`${task} was stopped before its retry.`);
    this.name = "TaskStoppedError";
  }
}

type Overrides = {
  /** For tests: replaces the configured model. */
  model?: LanguageModel;
  /** Replaces the `llm_calls` insert. */
  logCall?: (record: LlmCallRecord) => Promise<void>;
  /** Runs before the second call to the model. False stops the task. */
  beforeRetry?: () => Promise<boolean>;
  /** Receives each response, also one that is rejected. */
  onResponse?: (response: LlmResponse) => void;
  /** For tests: replaces `LLM_CALL_TIMEOUT_MS`. */
  timeoutMs?: number;
};

/** `issues` is empty when the response was accepted. */
export type LlmResponse = {
  task: TaskName;
  text: string | null;
  issues: string[];
};

type CallResult<Output> =
  | { ok: true; output: Output; text: string }
  | { ok: false; issues: string[]; text: string | null; retry: boolean };

/**
 * Runs one LLM task. This is the only function that calls a model.
 *
 * It retries once when the output is invalid, with the validation errors in the
 * conversation. The AI SDK itself retries rate limits and network errors.
 */
export async function runTask<N extends TaskName>(
  task: N,
  input: TaskInput<N>,
  overrides: Overrides = {},
): Promise<TaskOutput<N>> {
  const definition = tasks[task] as unknown as TaskDefinition<
    TaskInput<N>,
    TaskOutput<N>
  >;
  const parsedInput = definition.input.parse(input);

  if (readMode() === "fixture") {
    const output = tidy(
      definition,
      definition.output.parse(fixtures[task](parsedInput)),
      parsedInput,
    );
    const issues = findIssues(definition, output, parsedInput);
    if (issues.length > 0) {
      throw new LlmOutputError(task, "fixture", issues);
    }
    return output;
  }

  const { id, model } = overrides.model
    ? { id: "override", model: overrides.model }
    : getModel(definition.role);
  const reasoning = getReasoning(definition.role);
  const timeoutMs = overrides.timeoutMs ?? LLM_CALL_TIMEOUT_MS;
  const logCall = overrides.logCall ?? insertLlmCall;
  const messages: ModelMessage[] = [
    { role: "user", content: definition.prompt(parsedInput) },
  ];

  for (let call = 1; ; call += 1) {
    const result = await callModel(task, definition, parsedInput, {
      id,
      model,
      reasoning,
      timeoutMs,
      messages,
      logCall,
    });
    overrides.onResponse?.({
      task,
      text: result.text,
      issues: result.ok ? [] : result.issues,
    });
    if (result.ok) {
      return result.output;
    }
    if (!result.retry || call === MAX_CALLS) {
      throw new LlmOutputError(task, id, result.issues);
    }
    if (overrides.beforeRetry && !(await overrides.beforeRetry())) {
      throw new TaskStoppedError(task);
    }
    if (result.text) {
      messages.push(
        { role: "assistant", content: result.text },
        {
          role: "user",
          content: `That response was rejected:\n${result.issues.map((issue) => `- ${issue}`).join("\n")}\n\nReturn the complete corrected response.`,
        },
      );
    }
  }
}

function readMode(): "live" | "fixture" {
  const mode = process.env.LLM_MODE;
  if (mode !== "live" && mode !== "fixture") {
    throw new Error('LLM_MODE must be "live" or "fixture".');
  }
  return mode;
}

const tidy = <I, O>(definition: TaskDefinition<I, O>, output: O, input: I): O =>
  definition.tidy?.(output, input) ?? output;

function findIssues<I, O>(
  definition: TaskDefinition<I, O>,
  output: O,
  input: I,
): string[] {
  return [
    ...validateOutput(output, "", definition.verbatim),
    ...(definition.check?.(output, input) ?? []),
  ];
}

async function callModel<I, O>(
  task: TaskName,
  definition: TaskDefinition<I, O>,
  input: I,
  options: {
    id: string;
    model: LanguageModel;
    reasoning: Reasoning | undefined;
    timeoutMs: number;
    messages: ModelMessage[];
    logCall: (record: LlmCallRecord) => Promise<void>;
  },
): Promise<CallResult<O>> {
  const startedAt = performance.now();
  const log = async (
    usage: LanguageModelUsage | undefined,
    error: string | null,
  ) => {
    try {
      await options.logCall({
        task,
        model: options.id,
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
        durationMs: Math.round(performance.now() - startedAt),
        error,
      });
    } catch (cause) {
      // Losing a log row is better than losing a paid response.
      console.error(
        `Could not log the ${task} call to llm_calls:`,
        describeRootCause(cause),
      );
    }
  };

  try {
    const result = await generateText({
      model: options.model,
      reasoning: options.reasoning,
      instructions: definition.instructions,
      messages: options.messages,
      timeout: options.timeoutMs,
      output: Output.object({ schema: definition.output }),
    });

    if (result.finishReason !== "stop") {
      const stopped = stoppedEarly(result.finishReason, result.rawFinishReason);
      await log(result.usage, stopped.issues.join("; "));
      return stopped;
    }

    const output = tidy(definition, result.output as O, input);
    const issues = findIssues(definition, output, input);
    await log(result.usage, issues.length > 0 ? issues.join("; ") : null);
    return issues.length > 0
      ? { ok: false, issues, text: result.text, retry: true }
      : { ok: true, output, text: result.text };
  } catch (error) {
    if (NoObjectGeneratedError.isInstance(error)) {
      // The SDK also parses partial text, so an early stop can end up here.
      if (error.finishReason !== undefined && error.finishReason !== "stop") {
        const stopped = stoppedEarly(error.finishReason);
        await log(error.usage, stopped.issues.join("; "));
        return stopped;
      }
      const issues = describeSchemaError(error);
      await log(error.usage, issues.join("; "));
      return { ok: false, issues, text: error.text ?? null, retry: true };
    }
    await log(undefined, describe(error));
    throw error;
  }
}

function stoppedEarly(reason: FinishReason, rawReason?: string) {
  return {
    ok: false as const,
    issues: [`the model stopped early (${rawReason ?? reason})`],
    text: null,
    // "error" is a failed schema enforcement, which a clean retry can fix.
    // A length limit or a refusal would only happen again.
    retry: reason === "error",
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Drizzle's own message only repeats the query. The reason is in `cause`. */
function describeRootCause(error: unknown): string {
  let root = error;
  while (root instanceof Error && root.cause instanceof Error) {
    root = root.cause;
  }
  const code = root instanceof Error && "code" in root ? `${root.code} ` : "";
  return `${code}${describe(root)}`.trim();
}

function describeSchemaError(error: NoObjectGeneratedError): string[] {
  const validationError = error.cause instanceof Error ? error.cause.cause : null;
  if (validationError instanceof ZodError) {
    return validationError.issues.map(
      (issue) => `${issue.path.join(".") || "response"}: ${issue.message}`,
    );
  }
  return ["the response was not valid JSON"];
}
