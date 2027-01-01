"use client";

import { useActionState } from "react";
import { ERROR_BOX, MUTED, PRIMARY_BUTTON } from "@/components/ui";
import { startLesson } from "@/server/actions/lessons";

export function StartLessonButton({
  conceptId,
  label,
  planned,
}: {
  conceptId: string;
  label: string;
  /** Without a plan, the first click waits for one. */
  planned: boolean;
}) {
  const [error, action, pending] = useActionState(startLesson, null);
  return (
    <form action={action} className="flex flex-col items-start gap-3">
      <input type="hidden" name="conceptId" value={conceptId} />
      <button type="submit" disabled={pending} className={PRIMARY_BUTTON}>
        {label}
      </button>
      <p role="status" className={`${MUTED} empty:hidden`}>
        {pending
          ? planned
            ? "Opening the lesson…"
            : "Planning the lessons. This can take a minute."
          : null}
      </p>
      {error && !pending ? (
        <p role="alert" className={ERROR_BOX}>
          {error}
        </p>
      ) : null}
    </form>
  );
}
