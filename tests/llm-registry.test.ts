import { describe, expect, test } from "bun:test";
import { getModel } from "@/llm/registry";

const KEYS = {
  ANTHROPIC_API_KEY: "test",
  GOOGLE_GENERATIVE_AI_API_KEY: "test",
  OPENAI_COMPATIBLE_BASE_URL: "http://localhost:1234/v1",
};

function select(value: string) {
  const { id, model } = getModel("teacher", { ...KEYS, MODEL_TEACHER: value });
  return { id, modelId: typeof model === "string" ? model : model.modelId };
}

describe("getModel", () => {
  test.each([
    ["anthropic:claude-opus-5-6", "claude-opus-5-6"],
    ["google:gemini-4-neon", "gemini-4-neon"],
    ["openai-compatible:qwen3:32b", "qwen3:32b"],
  ])("resolves %s", (value, modelId) => {
    expect(select(value)).toEqual({ id: value, modelId });
  });

  test("names the variable that is missing", () => {
    expect(() => getModel("fast", KEYS)).toThrow("MODEL_FAST is not set");
    expect(() =>
      getModel("fast", { MODEL_FAST: "google:gemini-3.8-flash" }),
    ).toThrow("GOOGLE_GENERATIVE_AI_API_KEY is not set");
  });

  test.each(["claude-opus-5-6", "mistral:large", "anthropic:", "toString:x"])(
    "rejects %s",
    (value) => {
      expect(() => select(value)).toThrow('must be "provider:model-id"');
    },
  );
});
