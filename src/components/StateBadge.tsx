import type { LearnerConceptState } from "@/domain/constants";

const STATES: Record<LearnerConceptState, { label: string; color: string }> = {
  unknown: {
    label: "Not started",
    color:
      "border-zinc-300 bg-white text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
  },
  learning: {
    label: "Learning",
    color:
      "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-200",
  },
  known: {
    label: "Known",
    color:
      "border-sky-400 bg-sky-50 text-sky-900 dark:border-sky-600 dark:bg-sky-950 dark:text-sky-200",
  },
  mastered: {
    label: "Mastered",
    color:
      "border-emerald-500 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950 dark:text-emerald-200",
  },
};

export const stateLabel = (state: LearnerConceptState) => STATES[state].label;
export const stateColor = (state: LearnerConceptState) => STATES[state].color;

export function StateBadge({ state }: { state: LearnerConceptState }) {
  return (
    <span
      className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${stateColor(state)}`}
    >
      {stateLabel(state)}
    </span>
  );
}
