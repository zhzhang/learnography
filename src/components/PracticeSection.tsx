"use client";

import { useActionState, useState, useSyncExternalStore } from "react";
import { ExerciseCard } from "@/components/ExerciseCard";
import { RichText } from "@/components/RichText";
import { ERROR_BOX, MUTED, SECONDARY_BUTTON, TEXT_FIELD } from "@/components/ui";
import type { ExerciseView } from "@/db/queries/exercises";
import { type ExerciseProgress, newerProgress } from "@/domain/grading";
import { PRACTICE_LEVELS, type PracticeLevel } from "@/domain/practice";
import {
  type AddExercisesState,
  addMoreExercises,
} from "@/server/actions/exercises";

function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

const LEVEL_LABELS: Record<PracticeLevel, string> = {
  easier: "Easier",
  similar: "Similar",
  harder: "Harder",
};
const EMPTY: AddExercisesState = { message: null, error: null };

export function PracticeSection({
  conceptId,
  exercises,
  progress,
}: {
  conceptId: string;
  exercises: ExerciseView[];
  progress: Record<string, ExerciseProgress>;
}) {
  const [results, setResults] = useState<Record<string, ExerciseProgress>>({});
  return (
    <section id="practice" className="flex min-w-0 scroll-mt-6 flex-col gap-4">
      <h2 className="text-lg font-semibold">Practice</h2>
      <AddForm conceptId={conceptId} />
      {exercises.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {exercises.map((exercise) => (
            <PracticeItem
              key={exercise.id}
              exercise={exercise}
              progress={newerProgress(
                progress[exercise.id],
                results[exercise.id],
              )}
              onProgress={(next) =>
                setResults((all) => ({ ...all, [exercise.id]: next }))
              }
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function PracticeItem({
  exercise,
  progress,
  onProgress,
}: {
  exercise: ExerciseView;
  progress: ExerciseProgress;
  onProgress: (progress: ExerciseProgress) => void;
}) {
  // A side quest leads back here, so its exercise must be easy to find.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const hash = useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => "",
  );
  const open =
    chosen ??
    (hash === `#exercise-${exercise.id}` ||
      progress.help?.kind === "detour" ||
      progress.help?.kind === "variant" ||
      (exercise.variantOfId !== null && progress.seen === null));
  const state = progress.passed
    ? "Passed"
    : progress.attempts > 0
      ? "Tried"
      : "New";
  const label = `Practice · difficulty ${exercise.difficulty} of 5`;

  return (
    <li id={`exercise-${exercise.id}`} className="flex min-w-0 scroll-mt-6 flex-col gap-3">
      {open ? (
        <ExerciseCard
          exercise={exercise}
          label={label}
          progress={progress}
          onProgress={onProgress}
        />
      ) : (
        <div className="flex flex-col gap-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <p className={MUTED}>
            {label} · {state}
          </p>
          <RichText>{exercise.prompt}</RichText>
        </div>
      )}
      <button
        type="button"
        aria-expanded={open}
        className={`${SECONDARY_BUTTON} self-start`}
        onClick={() => setChosen(!open)}
      >
        {open ? "Close" : progress.attempts > 0 ? "Open" : "Answer"}
      </button>
    </li>
  );
}

function AddForm({ conceptId }: { conceptId: string }) {
  const [state, action, pending] = useActionState(addMoreExercises, EMPTY);
  return (
    <form
      action={action}
      className="flex flex-col gap-4 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <input type="hidden" name="conceptId" value={conceptId} />
      <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <legend className="mb-2 font-medium">
          Add 3 exercises, compared with your last one
        </legend>
        {PRACTICE_LEVELS.map((level) => (
          <label key={level} className="flex items-center gap-2">
            <input
              type="radio"
              name="level"
              value={level}
              defaultChecked={level === "similar"}
            />
            {LEVEL_LABELS[level]}
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-2 text-sm font-medium">
        Focus (optional)
        <input
          name="focus"
          maxLength={200}
          autoComplete="off"
          placeholder="more epsilon-delta"
          className={`${TEXT_FIELD} font-normal`}
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className={`${SECONDARY_BUTTON} self-start`}
      >
        Add exercises
      </button>
      <p role="status" className={`${MUTED} empty:hidden`}>
        {pending
          ? "Writing and checking the exercises. This can take a few minutes."
          : state.message}
      </p>
      {state.error && !pending ? (
        <p role="alert" className={ERROR_BOX}>
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
