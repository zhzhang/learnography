import type { Diagnosis } from "../llm/tasks/diagnose-gap";
import type { Explanation } from "../llm/tasks/reteach";

export type Cause = Diagnosis["cause"];

/** What `attempts.diagnosis` stores. Only `gap` and `explanation` are for the browser. */
export type StoredDiagnosis = Diagnosis & {
  /** What the learner wrote with "I am stuck", if anything. */
  note: string | null;
  /** Set when the app re-explained the gap. */
  explanation: Explanation | null;
};

/** One row of the attempt history of an exercise. */
export type StuckEvent = {
  /** "asked" is the "I am stuck" button. */
  kind: "pass" | "miss" | "blank" | "asked";
  /** Null while the event has no diagnosis. */
  cause: Cause | null;
  /** The app answered this event with a re-explanation. */
  explained: boolean;
};

export type StuckAction = "retry" | "reteach" | "detour";

/** From this many strikes on, the app looks for what is missing. */
const DIAGNOSE_AT = 2;
/** From this many strikes on, a second re-explanation would not help either. */
const DETOUR_AT = 3;

/** A blank answer shows nothing about a gap, so it changes nothing. */
const withoutBlanks = (history: StuckEvent[]) =>
  history.filter(({ kind }) => kind !== "blank");

type Revisable = {
  id: string;
  score: number | null;
  feedback: { blank: boolean; revises?: string | null } | null;
  diagnosis?: unknown;
  cause?: unknown;
  gap?: unknown;
  explanation?: unknown;
};

const diagnosed = (row: Revisable) =>
  row.diagnosis != null || row.cause != null || row.explanation != null;

/**
 * A reopened answer replaces the try it revises. The stuck flow then still sees
 * one miss, or a pass, instead of a second failed attempt.
 */
export function currentTries<T extends Revisable>(history: T[]): T[] {
  const tries: T[] = [];
  const indexOf = new Map<string, number>();
  for (const row of history) {
    const revises =
      row.score !== null ? (row.feedback?.revises ?? null) : null;
    const index = revises === null ? undefined : indexOf.get(revises);
    if (index === undefined) {
      indexOf.set(row.id, tries.length);
      tries.push(row);
      continue;
    }
    const previous = tries[index];
    const keep = diagnosed(row) ? row : previous;
    tries[index] = {
      ...previous,
      ...row,
      id: previous.id,
      diagnosis: keep.diagnosis,
      cause: keep.cause,
      gap: keep.gap,
      explanation: keep.explanation,
      feedback: row.feedback
        ? { ...row.feedback, revises: null }
        : row.feedback,
    };
    indexOf.set(row.id, index);
  }
  return tries;
}

/** "I am stuck" counts as the second miss, or as one more miss after that. */
function countStrikes(events: StuckEvent[]): number {
  return events.reduce(
    (strikes, { kind }) =>
      kind === "asked" ? Math.max(strikes + 1, DIAGNOSE_AT) : strikes + 1,
    0,
  );
}

/** Whether the latest event needs a diagnosis before the app can react to it. */
export function needsDiagnosis(history: StuckEvent[]): boolean {
  const events = withoutBlanks(history);
  return (
    events.length > 0 &&
    !events.some(({ kind }) => kind === "pass") &&
    events[events.length - 1].cause === null &&
    countStrikes(events) >= DIAGNOSE_AT
  );
}

/**
 * The third-miss rule: after a re-explanation that did not help, the next step is
 * upstream, whatever the diagnosis says. A foundational concept has no upstream.
 */
export function mustDetour(
  history: StuckEvent[],
  foundational: boolean,
): boolean {
  const events = withoutBlanks(history);
  return (
    !foundational &&
    countStrikes(events) >= DETOUR_AT &&
    events.slice(0, -1).some(({ explained }) => explained)
  );
}

/** What the app does after the latest event, from the history of one exercise. */
export function decideNext(
  history: StuckEvent[],
  foundational: boolean,
): StuckAction {
  const events = withoutBlanks(history);
  if (
    events.some(({ kind }) => kind === "pass") ||
    countStrikes(events) < DIAGNOSE_AT
  ) {
    return "retry";
  }
  if (mustDetour(events, foundational)) {
    return "detour";
  }
  switch (events[events.length - 1].cause) {
    case null:
      return "retry";
    case "slip":
      // The same learner does not slip twice on what they know.
      return events.slice(0, -1).some(({ cause }) => cause === "slip")
        ? "reteach"
        : "retry";
    case "current_concept":
      return "reteach";
    case "prerequisite":
      return foundational ? "reteach" : "detour";
  }
}

/** The help that an exercise shows. It has no evidence, which can quote a key. */
export type HelpView =
  /** The learner is stuck, and nothing has looked for the gap yet. */
  | { kind: "needed" }
  | { kind: "slip"; gap: string }
  | { kind: "explained"; explanation: Explanation }
  /** A side quest is open. The exercise waits for it. */
  | {
      kind: "detour";
      detourId: string;
      concept: string;
      gap: string;
      sessionId: string | null;
    }
  /** The side quest is over, but the variant of the exercise does not exist. */
  | { kind: "variant"; detourId: string; writing: boolean };

type Version = { id: string; variantOfId: string | null };

/**
 * Leaves one version of each exercise: a variant replaces the failed exercise
 * once the side quest is over. It is written earlier, so it must stay hidden.
 */
export function currentVersions<E extends Version>(
  exercises: E[],
  progress: Record<string, { passed: boolean; help: HelpView | null }>,
): E[] {
  const replaced = new Set(
    exercises.flatMap(({ variantOfId }) => {
      const original = variantOfId === null ? undefined : progress[variantOfId];
      return variantOfId === null ||
        original?.passed ||
        original?.help?.kind === "detour"
        ? []
        : [variantOfId];
    }),
  );
  return exercises.filter(
    ({ id, variantOfId }) =>
      !replaced.has(id) && (variantOfId === null || replaced.has(variantOfId)),
  );
}

/** The detours inside a detour, at any depth. */
export function nestedDetours(
  id: string,
  detours: { id: string; parentDetourId: string | null }[],
): string[] {
  return detours
    .filter(({ parentDetourId }) => parentDetourId === id)
    .flatMap((detour) => [detour.id, ...nestedDetours(detour.id, detours)]);
}
