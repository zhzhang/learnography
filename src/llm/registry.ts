import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export const ROLES = ["teacher", "grader", "verifier", "fast"] as const;
export type Role = (typeof ROLES)[number];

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
