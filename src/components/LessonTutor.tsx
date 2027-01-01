"use client";

import { type FormEvent, useState, useTransition } from "react";
import { RichText, RichTextBlock } from "@/components/RichText";
import {
  CONNECTION_ERROR,
  ERROR_BOX,
  MUTED,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  TEXT_FIELD,
} from "@/components/ui";
import { askLessonTutor } from "@/server/actions/tutor";

type Message = { role: "learner" | "tutor"; text: string };

export function LessonTutor({
  sessionId,
  onChanged,
}: {
  sessionId: string;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [changes, setChanges] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const ask = (event: FormEvent) => {
    event.preventDefault();
    const question = draft.trim();
    if (!question || pending) {
      return;
    }
    const history = messages;
    setDraft("");
    setError(null);
    setMessages((all) => [...all, { role: "learner", text: question }]);
    startTransition(async () => {
      try {
        const result = await askLessonTutor({
          sessionId,
          question,
          history,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setMessages((all) => [
          ...all,
          { role: "tutor", text: result.value.reply },
        ]);
        if (result.value.changes.length > 0) {
          setChanges(result.value.changes.map(({ problem }) => problem));
          onChanged();
        }
      } catch {
        setError(CONNECTION_ERROR);
      }
    });
  };

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="lesson-tutor"
        className={`${PRIMARY_BUTTON} fixed right-4 bottom-4 z-30 shadow-lg`}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "Close tutor" : "Ask the tutor"}
      </button>
      {open ? (
        <section
          id="lesson-tutor"
          role="dialog"
          aria-label="Lesson tutor"
          className="fixed right-4 bottom-20 z-30 flex max-h-[min(32rem,70vh)] w-[min(24rem,calc(100vw-2rem))] flex-col gap-3 rounded-xl border border-zinc-200 bg-background p-4 shadow-xl dark:border-zinc-800"
        >
          <header className="flex flex-col gap-1">
            <h2 className="font-semibold">Lesson tutor</h2>
            <p className={MUTED}>
              Ask about this lesson. The tutor will not give an answer key
              before the exercise is graded.
            </p>
          </header>
          <ol
            aria-live="polite"
            className="flex min-h-24 flex-1 flex-col gap-3 overflow-y-auto"
          >
            {messages.length === 0 ? (
              <li className={MUTED}>
                Ask what a definition means, or point out something unclear.
              </li>
            ) : (
              messages.map((message, i) => (
                <li
                  key={i}
                  className={
                    message.role === "learner"
                      ? "self-end rounded-lg bg-zinc-100 px-3 py-2 text-sm dark:bg-zinc-900"
                      : "self-start rounded-lg bg-sky-50 px-3 py-2 text-sm dark:bg-sky-950/40"
                  }
                >
                  <RichTextBlock>{message.text}</RichTextBlock>
                </li>
              ))
            )}
          </ol>
          {changes.length > 0 ? (
            <div
              role="status"
              className="rounded-lg bg-sky-50 p-3 text-sm dark:bg-sky-950/40"
            >
              <p className="font-medium">The lesson was updated</p>
              <ul className="mt-1 flex flex-col gap-1">
                {changes.map((problem, i) => (
                  <li key={i}>
                    <RichText>{problem}</RichText>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className={ERROR_BOX}>
              {error}
            </p>
          ) : null}
          <form className="flex flex-col gap-2" onSubmit={ask}>
            <label className="sr-only" htmlFor="tutor-question">
              Question for the tutor
            </label>
            <textarea
              id="tutor-question"
              className={`${TEXT_FIELD} min-h-16 font-normal`}
              value={draft}
              maxLength={2000}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="What is unclear?"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={SECONDARY_BUTTON}
                onClick={() => setOpen(false)}
              >
                Close
              </button>
              <button
                type="submit"
                className={PRIMARY_BUTTON}
                disabled={pending || !draft.trim()}
              >
                {pending ? "Asking…" : "Ask"}
              </button>
            </div>
          </form>
        </section>
      ) : null}
    </>
  );
}
