"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { MissingFixtureError } from "@/llm/fixtures";
import { LlmOutputError, runTask } from "@/llm/run";
import { conceptProposal } from "@/llm/tasks/shared";
import { validateOutput } from "@/llm/validate";
import { seedGraph } from "@/server/seed";

const MAX_SEED_LENGTH = 200;

// The browser sends the previous state back, so it is checked like other input.
const seedState = z.object({
  seed: z.string().max(MAX_SEED_LENGTH),
  /** The meanings to choose from. Empty unless the seed is ambiguous. */
  candidates: z.array(conceptProposal).max(3),
  error: z.string().nullable(),
});
export type SeedState = z.infer<typeof seedState>;

/**
 * Seeds the graph and opens the concept. An ambiguous seed returns its meanings
 * instead, and the next call has the index of one of them as `choice`.
 */
export async function submitSeed(
  previous: SeedState,
  formData: FormData,
): Promise<SeedState> {
  const choice = formData.get("choice");
  return choice === null
    ? submitText(String(formData.get("seed") ?? "").trim())
    : submitChoice(previous, Number(choice));
}

async function submitText(seed: string): Promise<SeedState> {
  const state: SeedState = { seed, candidates: [], error: null };
  if (!seed) {
    return { ...state, error: "Enter a concept." };
  }
  if (seed.length > MAX_SEED_LENGTH) {
    return {
      ...state,
      seed: seed.slice(0, MAX_SEED_LENGTH),
      error: `Use at most ${MAX_SEED_LENGTH} characters.`,
    };
  }

  let conceptId: string;
  try {
    const { candidates } = await runTask("resolveSeed", { seed });
    if (candidates.length > 1) {
      return { ...state, candidates };
    }
    const target = await seedGraph({ seedText: seed, proposal: candidates[0] });
    conceptId = target.id;
  } catch (error) {
    return { ...state, error: explain(error) };
  }
  redirect(`/concepts/${conceptId}`);
}

async function submitChoice(
  previous: SeedState,
  choice: number,
): Promise<SeedState> {
  const parsed = seedState.safeParse(previous);
  const proposal = parsed.data?.candidates[choice];
  if (!parsed.success || !proposal || validateOutput(proposal).length > 0) {
    return {
      seed: "",
      candidates: [],
      error: "That choice is no longer available. Enter the concept again.",
    };
  }

  let conceptId: string;
  try {
    const target = await seedGraph({ seedText: parsed.data.seed, proposal });
    conceptId = target.id;
  } catch (error) {
    return { ...parsed.data, error: explain(error) };
  }
  redirect(`/concepts/${conceptId}`);
}

function explain(error: unknown): string {
  console.error("Could not seed the graph:", error);
  if (error instanceof MissingFixtureError) {
    return error.message;
  }
  if (error instanceof LlmOutputError) {
    return "The model gave an unusable answer twice. Try again.";
  }
  return "Something went wrong. The server log has the details. Try again.";
}
