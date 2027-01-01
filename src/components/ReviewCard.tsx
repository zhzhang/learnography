"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { RichText, RichTextBlock } from "@/components/RichText";
import {
  CONNECTION_ERROR,
  ERROR_BOX,
  MUTED,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
} from "@/components/ui";
import type { ReviewGrade } from "@/domain/review";
import { getSolution } from "@/server/actions/exercises";
import { rateRecall } from "@/server/actions/reviews";
import type { ReviewItem } from "@/server/reviews";

const GRADES: [ReviewGrade, string][] = [
  ["again", "Forgot it"],
  ["hard", "Hard"],
  ["good", "Good"],
  ["easy", "Easy"],
];

/** One question: recall the answer, look at it, and say how well it went. */
export function ReviewCard({
  sessionId,
  item,
}: {
  sessionId: string;
  item: ReviewItem;
}) {
  const { conceptId, title, reps, exercise, recap } = item;
  const router = useRouter();
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (action: () => Promise<void>) =>
    startTransition(async () => {
      setError(null);
      try {
        await action();
      } catch {
        setError(CONNECTION_ERROR);
      }
    });

  const reveal = () =>
    run(async () => {
      if (!exercise) {
        setAnswer(recap ?? "There is no summary of this concept.");
        return;
      }
      const result = await getSolution(exercise.id);
      if (result.ok) {
        setAnswer(result.value);
      } else {
        setError(result.error);
      }
    });

  const rate = (grade: ReviewGrade) =>
    run(async () => {
      const result = await rateRecall({ sessionId, conceptId, reps, grade });
      if (!result.ok) {
        setError(result.error);
      } else if (result.value) {
        router.push(`/done/${sessionId}`);
      }
    });

  return (
    <article
      aria-label={title}
      className="flex flex-col gap-5 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
    >
      <p className={MUTED}>{title}</p>
      <div className="text-lg">
        <RichTextBlock>
          {exercise?.prompt ??
            `From memory: define **${title}**, and state its main result.`}
        </RichTextBlock>
      </div>
      {exercise?.options ? (
        <ul className="flex flex-col gap-2">
          {exercise.options.map((option, i) => (
            <li
              key={i}
              className="rounded-lg border border-zinc-300 p-3 dark:border-zinc-700"
            >
              <RichText>{option}</RichText>
            </li>
          ))}
        </ul>
      ) : null}

      {answer === null ? (
        <button
          type="button"
          className={`${PRIMARY_BUTTON} self-start`}
          disabled={pending}
          onClick={reveal}
        >
          Show the answer
        </button>
      ) : (
        <>
          <section
            aria-label="Answer"
            className="rounded-lg bg-zinc-100 p-4 dark:bg-zinc-900"
          >
            <RichTextBlock>{answer}</RichTextBlock>
          </section>
          <fieldset disabled={pending} className="flex flex-wrap gap-3">
            <legend className="mb-3 text-sm font-medium">
              How well did you remember it?
            </legend>
            {GRADES.map(([grade, label]) => (
              <button
                key={grade}
                type="button"
                className={SECONDARY_BUTTON}
                onClick={() => rate(grade)}
              >
                {label}
              </button>
            ))}
          </fieldset>
        </>
      )}
      {error ? (
        <p role="alert" className={ERROR_BOX}>
          {error}
        </p>
      ) : null}
    </article>
  );
}
