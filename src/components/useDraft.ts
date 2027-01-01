import { useCallback, useMemo, useSyncExternalStore } from "react";
import { z } from "zod";

// An unfinished answer stays in this browser, so that closing the tab loses
// nothing. Graded answers are in the database.
const draftSchema = z.object({
  text: z.string(),
  mode: z.enum(["formula", "proof"]),
  /** The hints that the learner has opened. */
  hints: z.array(z.string()),
});
export type Draft = z.infer<typeof draftSchema>;

const listeners = new Set<() => void>();
// Used when the browser blocks localStorage.
const memory = new Map<string, string>();

function read(key: string): string | null {
  try {
    return localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: string) {
  memory.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    // The draft still lives in memory until the page closes.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function parse(saved: string | null, empty: Draft): Draft {
  if (saved === null) {
    return empty;
  }
  try {
    return draftSchema.parse(JSON.parse(saved));
  } catch {
    return empty;
  }
}

export function useDraft(
  exerciseId: string,
  defaultMode: Draft["mode"],
): [Draft, (change: Partial<Draft>) => void] {
  const key = `learnography:draft:${exerciseId}`;
  const saved = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  const empty = useMemo<Draft>(
    () => ({ text: "", mode: defaultMode, hints: [] }),
    [defaultMode],
  );
  const draft = useMemo(() => parse(saved, empty), [saved, empty]);
  const update = useCallback(
    (change: Partial<Draft>) =>
      write(key, JSON.stringify({ ...parse(read(key), empty), ...change })),
    [key, empty],
  );
  return [draft, update];
}
