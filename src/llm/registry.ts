import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export const ROLES = ["teacher", "grader", "verifier", "fast"] as const;
export type Role = (typeof ROLES)[number];

/** How much a model thinks. The names are those of the AI SDK. */
const REASONING_LEVELS = [
  "provider-default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export type Reasoning = (typeof REASONING_LEVELS)[number];

// With its default, the verifier thought for over 4 minutes about one lesson.
const DEFAULT_REASONING: Partial<Record<Role, Reasoning>> = {
  verifier: "medium",
};

type Env = Record<string, string | undefined>;
type ReadVariable = (name: string) => string;

const PROVIDERS: Record<
  string,
  (modelId: string, read: ReadVariable, env: Env) => LanguageModel
> = {
  anthropic: (modelId, read) =>
    createAnthropic({ apiKey: read("ANTHROPIC_API_KEY") })(modelId),
  google: (modelId, read) =>
    createGoogleGenerativeAI({
      apiKey: read("GOOGLE_GENERATIVE_AI_API_KEY"),
    })(modelId),
  // The key is optional, because local servers often have none.
  "openai-compatible": (modelId, read, env) =>
    createOpenAICompatible({
      name: "openai-compatible",
      baseURL: read("OPENAI_COMPATIBLE_BASE_URL"),
      apiKey: env.OPENAI_COMPATIBLE_API_KEY || undefined,
      supportsStructuredOutputs: true,
    })(modelId),
};

export function modelVariable(role: Role): string {
  return `MODEL_${role.toUpperCase()}`;
}

/** Returns `REASONING_<ROLE>`, or the default of the role. */
export function getReasoning(
  role: Role,
  env: Env = process.env,
): Reasoning | undefined {
  const variable = `REASONING_${role.toUpperCase()}`;
  const value = env[variable];
  if (!value) {
    return DEFAULT_REASONING[role];
  }
  const level = REASONING_LEVELS.find((item) => item === value);
  if (!level) {
    throw new Error(
      `${variable} must be one of: ${REASONING_LEVELS.join(", ")}.`,
    );
  }
  return level;
}

/** Returns the model that `MODEL_<ROLE>` selects as "provider:model-id". */
export function getModel(
  role: Role,
  env: Env = process.env,
): { id: string; model: LanguageModel } {
  const variable = modelVariable(role);
  const id = env[variable];
  if (!id) {
    throw new Error(`${variable} is not set. Copy it from .env.example.`);
  }

  // Only the first colon separates: some model ids contain one.
  const separator = id.indexOf(":");
  const provider = id.slice(0, Math.max(separator, 0));
  const modelId = id.slice(separator + 1);
  if (!Object.hasOwn(PROVIDERS, provider) || !modelId) {
    throw new Error(
      `${variable} must be "provider:model-id", where provider is one of: ${Object.keys(PROVIDERS).join(", ")}.`,
    );
  }

  const read: ReadVariable = (name) => {
    const value = env[name];
    if (!value) {
      throw new Error(`${name} is not set. ${variable} needs it.`);
    }
    return value;
  };
  return { id, model: PROVIDERS[provider](modelId, read, env) };
}
