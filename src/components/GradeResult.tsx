"use client";

import { useState, useTransition } from "react";
import { RichText, RichTextBlock } from "@/components/RichText";
import {
  CONNECTION_ERROR,
  ERROR_BOX,
  MUTED,
  SECONDARY_BUTTON,
  TEXT_FIELD,
} from "@/components/ui";
import type { AttemptView, ExerciseProgress } from "@/domain/grading";
import { disputeGrade } from "@/server/actions/exercises";

function points({ items, passed }: AttemptView): string {
  if (items.length === 0) {
    return passed ? "Correct" : "Not yet";
  }
  const total = items.reduce((sum, item) => sum + item.points, 0);
  const earned = items.reduce((sum, i) => sum + (i.met ? i.points : 0), 0);
  return `${passed ? "Passed" : "Not yet"} · ${earned} of ${total} points`;
}

export function GradeResult({
  attempt,
  onProgress,
}: {
  attempt: AttemptView;
  onProgress: (progress: ExerciseProgress) => void;
}) {
  const { passed, feedback, items } = attempt;
  return (
    <section
      aria-label="Result"
      className={`flex flex-col gap-4 rounded-xl border p-4 ${
        passed
          ? "border-emerald-500 bg-emerald-50 dark:border-emerald-700 dark:bg-emerald-950/40"
          : "border-amber-400 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40"
      }`}
    >
      <p role="status" className="font-semibold">
        {points(attempt)}
      </p>
      <RichTextBlock>{feedback}</RichTextBlock>
      {items.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.rubricId} className="flex gap-3 text-sm">
              <span aria-hidden className="font-semibold">
                {item.met ? "✓" : "✗"}
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <div className="font-medium">
                  <span className="sr-only">
                    {item.met ? "Met: " : "Not met: "}
                  </span>
                  <RichText>{item.criterion}</RichText>
                </div>
                <div className="text-zinc-700 dark:text-zinc-300">
                  <RichText>{item.evidence}</RichText>
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  {item.met ? item.points : 0} of {item.points}{" "}
                  {item.points === 1 ? "point" : "points"}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <Dispute attempt={attempt} onProgress={onProgress} />
    </section>
  );
}

function Dispute({
  attempt,
  onProgress,
}: {
  attempt: AttemptView;
  onProgress: (progress: ExerciseProgress) => void;
}) {
  const [open, setOpen] = useState(false);
  const [objection, setObjection] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (attempt.dispute === null) {
    return null;
  }
  if (attempt.dispute !== "available") {
    return (
      <p className={MUTED}>
        {attempt.dispute === "changed"
          ? "A second model graded this answer again and changed the grade."
          : "A second model graded this answer again. The grade stays."}
      </p>
    );
  }
  if (!open) {
    return (
      <button
        type="button"
        className={`${SECONDARY_BUTTON} self-start`}
        onClick={() => setOpen(true)}
      >
        Dispute this grade
      </button>
    );
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await disputeGrade({ attemptId: attempt.id, objection });
        if (result.ok) {
          onProgress(result.value);
        } else {
          setError(result.error);
        }
      } catch {
        setError(CONNECTION_ERROR);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-2 text-sm font-medium">
        What did the grader miss? (optional)
        <textarea
          className={`${TEXT_FIELD} min-h-20 font-normal`}
          value={objection}
          maxLength={1000}
          onChange={(event) => setObjection(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={SECONDARY_BUTTON}
          disabled={pending}
          onClick={submit}
        >
          Grade it again
        </button>
        <p role="status" className={MUTED}>
          {pending ? "A second model is checking your answer…" : null}
        </p>
      </div>
      {error ? (
        <p role="alert" className={ERROR_BOX}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
