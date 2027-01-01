"use client";

import { type FormEvent, useEffect, useId, useState, useTransition } from "react";
import { GradeResult } from "@/components/GradeResult";
import { MathInput } from "@/components/MathInput";
import { RichText, RichTextBlock } from "@/components/RichText";
import { StuckForm, StuckHelp } from "@/components/StuckHelp";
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
import {
  canReopen,
  type ExerciseProgress,
  isCodeGraded,
} from "@/domain/grading";
import { getHint, getSolution, submitAnswer } from "@/server/actions/exercises";
import { askForHelp } from "@/server/actions/stuck";
import type { ActionResult } from "@/server/action-result";
import { fromStoredAnswer, toTypstSource } from "@/lib/typst-source";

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
  // Not a transition: React would keep `grading` set until this is over, too.
  const [looking, setLooking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const { latest, passed, help, seen } = progress;
  const isNewVersion = exercise.variantOfId !== null;
  /** The answer form is closed, because another step comes first. */
  const waits =
    help?.kind === "detour" || (help?.kind === "variant" && help.writing);
  const retryAfterHelp = help?.kind === "slip" || help?.kind === "explained";
  const reopenable = canReopen(kind);
  const showForm =
    !waits &&
    (kind === "multiple_choice"
      ? !passed
      : latest === null || editing || retryAfterHelp);
  const opened = draft.hints.length;

  const restore = (answer: string) => {
    if (kind === "numeric") {
      updateDraft({ text: answer });
      return;
    }
    updateDraft(fromStoredAnswer(kind, answer));
  };

  useEffect(() => {
    if (retryAfterHelp && latest) {
      restore(latest.answer);
    }
    // Restore the graded answer when help asks the learner to try again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryAfterHelp, latest?.id]);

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

  async function lookForGap(
    lastSeen: string | null,
    asked: Parameters<typeof askForHelp>[0]["asked"],
  ) {
    setLooking(true);
    await call(
      askForHelp({ exerciseId: id, seen: lastSeen, asked }),
      (next) => {
        onProgress(next);
        setAsking(false);
      },
    );
    setLooking(false);
  }

  const submit = (answer: string) =>
    startGrading(() =>
      call(
        submitAnswer({
          exerciseId: id,
          answer,
          hintsUsed: opened,
          seen,
          revises:
            reopenable && editing && latest && !retryAfterHelp
              ? latest.id
              : null,
        }),
        (next) => {
          onProgress(next);
          setAsking(false);
          setEditing(false);
          if (next.help?.kind === "needed") {
            void lookForGap(next.seen, null);
          }
        },
      ),
    );

  const ask = (note: string) =>
    lookForGap(seen, {
      draft: isCodeGraded(kind)
        ? draft.text
        : toTypstSource(draft.mode, draft.text),
      note,
      hintsUsed: opened,
    });

  return (
    <article
      aria-label={label}
      className="flex min-w-0 flex-col gap-5 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
    >
      <header className="flex flex-col gap-3">
        <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
          {isNewVersion ? `${label} · New version` : label}
        </p>
        {isNewVersion && progress.seen === null ? (
          <p className="text-sm text-sky-800 dark:text-sky-200">
            Welcome back. This is a new version of the exercise that you left.
          </p>
        ) : null}
        <RichTextBlock>{exercise.prompt}</RichTextBlock>
      </header>

      {showForm ? (
        <AnswerForm
          exercise={exercise}
          draft={draft}
          updateDraft={updateDraft}
          pending={grading || looking}
          onSubmit={submit}
        />
      ) : null}

      {editing && !retryAfterHelp ? (
        <button
          type="button"
          className={`${SECONDARY_BUTTON} self-start`}
          disabled={grading || looking}
          onClick={() => setEditing(false)}
        >
          Cancel
        </button>
      ) : null}

      <p role="status" className={`${MUTED} empty:hidden`}>
        {grading && !isCodeGraded(kind)
          ? "Grading your answer. This can take half a minute."
          : looking
            ? "Looking for what is missing. This can take a minute."
            : null}
      </p>
      {error ? (
        <p role="alert" className={ERROR_BOX}>
          {error}
        </p>
      ) : null}

      {latest && !grading && !editing ? (
        <>
          {reopenable && !showForm ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Your answer</h3>
              {kind === "numeric" ? (
                <p className="rounded-lg bg-zinc-100 p-3 text-sm dark:bg-zinc-900">
                  {latest.answer}
                </p>
              ) : (
                <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-zinc-100 p-3 text-xs dark:bg-zinc-900">
                  {latest.answer}
                </pre>
              )}
              {!waits ? (
                <button
                  type="button"
                  className={`${SECONDARY_BUTTON} self-start`}
                  disabled={looking}
                  onClick={() => {
                    restore(latest.answer);
                    setEditing(true);
                  }}
                >
                  Edit
                </button>
              ) : null}
            </div>
          ) : null}
          <GradeResult
            key={latest.id}
            attempt={latest}
            onProgress={onProgress}
          />
        </>
      ) : null}

      {help && !grading && !looking ? (
        <StuckHelp help={help} onLook={() => void lookForGap(seen, null)} />
      ) : null}
      {asking && !looking ? (
        <StuckForm
          onAsk={(note) => void ask(note)}
          onCancel={() => setAsking(false)}
        />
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
        {exercise.afterCard === null &&
        !passed &&
        !waits &&
        !asking &&
        help?.kind !== "needed" ? (
          <button
            type="button"
            className={SECONDARY_BUTTON}
            disabled={grading || looking}
            onClick={() => setAsking(true)}
          >
            I am stuck
          </button>
        ) : null}
        {!passed && !waits && opened < hintCount ? (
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
