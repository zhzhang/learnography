import { getDb } from "../client";
import { llmCalls } from "../schema";

export type LlmCallRecord = typeof llmCalls.$inferInsert;

export async function insertLlmCall(record: LlmCallRecord): Promise<void> {
  await getDb().insert(llmCalls).values(record);
}
