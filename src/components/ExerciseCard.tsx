"use client";

import { type FormEvent, useId, useState, useTransition } from "react";
import { GradeResult } from "@/components/GradeResult";
import { MathInput } from "@/components/MathInput";
import { RichText, RichTextBlock } from "@/components/RichText";
import {
  CONNECTION_ERROR,
  ERROR_BOX,
  MUTED,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  TEXT_FIELD,
} from "@/components/ui";
import { type Draft, useDraft } from "@/components/useDraft";
import type { ExerciseView } from "@/db/queries/exercises";
import { type ExerciseProgress, isCodeGraded } from "@/domain/grading";
import { getHint, getSolution, submitAnswer } from "@/server/actions/exercises";
import type { ActionResult } from "@/server/action-result";

type Props = {
  exercise: ExerciseView;
  label: string;
  progress: ExerciseProgress;
  onProgress: (progress: ExerciseProgress) => void;
};

export function ExerciseCard({ exercise, label, progress, onProgress }: Props) {
  const { id, kind, hintCount } = exercise;
  const [draft, updateDraft] = useDraft(
    id,
    kind === "formula" ? "formula" : "proof",
  );
  const [solution, setSolution] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [grading, startGrading] = useTransition();
  const [loading, startLoading] = useTransition();
  const { latest, passed } = progress;
  const opened = draft.hints.length;

  /** Runs a Server Action and shows its error. */
  async function call<T>(
    action: Promise<ActionResult<T>>,
    onValue: (value: T) => void,
  ) {
    setError(null);
    try {
      const result = await action;
      if (result.ok) {
        onValue(result.value);
      } else {
        setError(result.error);
      }
    } catch {
      setError(CONNECTION_ERROR);
    }
  }

  const submit = (answer: string) =>
    startGrading(() =>
      call(
        submitAnswer({ exerciseId: id, answer, hintsUsed: opened }),
        onProgress,
      ),
    );

  return (
    <article
      aria-label={label}
      className="flex flex-col gap-5 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
    >
      <header className="flex flex-col gap-3">
        <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
          {label}
        </p>
        <RichTextBlock>{exercise.prompt}</RichTextBlock>
      </header>

      {passed ? null : (
        <AnswerForm
          exercise={exercise}
          draft={draft}
          updateDraft={updateDraft}
          pending={grading}
          onSubmit={submit}
        />
      )}

      <p role="status" className={`${MUTED} empty:hidden`}>
        {grading && !isCodeGraded(kind)
          ? "Grading your answer. This can take half a minute."
          : null}
      </p>
      {error ? (
        <p role="alert" className={ERROR_BOX}>
          {error}
        </p>
      ) : null}

      {latest && !grading ? (
        <>
          {passed && !isCodeGraded(kind) ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Your answer</h3>
              <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-zinc-100 p-3 text-xs dark:bg-zinc-900">
                {latest.answer}
              </pre>
            </div>
          ) : null}
          <GradeResult
            key={latest.id}
            attempt={latest}
            onProgress={onProgress}
          />
        </>
      ) : null}

      {opened > 0 ? (
        <ol aria-label="Hints" className="flex flex-col gap-2">
          {draft.hints.map((hint, i) => (
            <li
              key={i}
              className="rounded-lg bg-sky-50 p-3 text-sm dark:bg-sky-950/40"
            >
              <RichText>{hint}</RichText>
            </li>
          ))}
        </ol>
      ) : null}

      <div className="flex flex-wrap gap-3 empty:hidden">
        {!passed && opened < hintCount ? (
          <button
            type="button"
            className={SECONDARY_BUTTON}
            disabled={loading || grading}
            onClick={() =>
              startLoading(() =>
                call(getHint({ exerciseId: id, index: opened }), (hint) =>
                  updateDraft({ hints: [...draft.hints, hint] }),
                ),
              )
            }
          >
            Show a hint ({opened} of {hintCount} open)
          </button>
        ) : null}
        {progress.canOpenSolution && solution === null ? (
          <button
            type="button"
            className={SECONDARY_BUTTON}
            disabled={loading || grading}
            onClick={() =>
              startLoading(() => call(getSolution(id), setSolution))
            }
          >
            Show the solution
          </button>
        ) : null}
      </div>

      {solution !== null ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Solution</h3>
          <RichTextBlock>{solution}</RichTextBlock>
        </section>
      ) : null}
    </article>
  );
}

function AnswerForm({
  exercise: { kind, options },
  draft,
  updateDraft,
  pending,
  onSubmit,
}: {
  exercise: ExerciseView;
  draft: Draft;
  updateDraft: (change: Partial<Draft>) => void;
  pending: boolean;
  onSubmit: (answer: string) => void;
}) {
  const name = useId();

  if (!isCodeGraded(kind)) {
    return (
      <MathInput
        mode={draft.mode}
        value={draft.text}
        pending={pending}
        onModeChange={(mode) => updateDraft({ mode })}
        onChange={(text) => updateDraft({ text })}
        onSubmit={onSubmit}
      />
    );
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onSubmit(draft.text);
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
      {kind === "multiple_choice" ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Options</legend>
          {options?.map((option, i) => (
            <label
              key={i}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-zinc-300 p-3 has-checked:border-foreground has-checked:bg-zinc-50 dark:border-zinc-700 dark:has-checked:bg-zinc-900"
            >
              <input
                type="radio"
                name={name}
                value={i}
                checked={draft.text === String(i)}
                onChange={() => updateDraft({ text: String(i) })}
                className="mt-1"
              />
              <span className="min-w-0">
                <RichText>{option}</RichText>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <label className="flex flex-col gap-2 text-sm font-medium">
          Your answer, as a number
          <input
            className={`${TEXT_FIELD} max-w-48 font-normal`}
            value={draft.text}
            onChange={(event) => updateDraft({ text: event.target.value })}
            autoComplete="off"
            inputMode="text"
          />
        </label>
      )}
      <button
        type="submit"
        disabled={pending || !draft.text.trim()}
        className={`${PRIMARY_BUTTON} self-start`}
      >
        Check
      </button>
    </form>
  );
}
