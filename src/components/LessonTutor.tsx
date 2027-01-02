"use client";

import { type FormEvent, useEffect, useState } from "react";
import { RichText, RichTextBlock } from "@/components/RichText";
import {
  CONNECTION_ERROR,
  ERROR_BOX,
  MUTED,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  TEXT_FIELD,
} from "@/components/ui";
import { useTutorRewrite } from "@/components/useTutorRewrite";
import {
  formatTutorElapsed,
  tutorFabLabel,
  tutorIsWorking,
  tutorWorkMessage,
  type TutorWork,
} from "@/domain/tutor";
import type { RefactorChange } from "@/llm/tasks/propose-refactor";
import {
  applyTutorRefactor,
  askLessonTutor,
  proposeTutorRefactor,
} from "@/server/actions/tutor";

type Message = { role: "learner" | "tutor"; text: string };

type Proposal = {
  request: string;
  fingerprint: string;
  changes: RefactorChange[];
  preview: string[];
};

type PendingKind = "asking" | "proposing" | "applying";

/** Two timed-out model calls, plus the graph write. A hung action must not last longer. */
const TUTOR_WAIT_MS = 15 * 60_000;
const TUTOR_TIMEOUT =
  "The tutor did not finish in time. Reload the page to see whether the change was saved.";

async function waitForTutor<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(TUTOR_TIMEOUT)), TUTOR_WAIT_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function Spinner() {
  return (
    <span
      aria-hidden
      className="inline-block size-3.5 shrink-0 animate-spin rounded-full border-2 border-current/30 border-t-current motion-reduce:animate-none"
    />
  );
}

function Elapsed({ active }: { active: boolean }) {
  const [ms, setMs] = useState(0);
  useEffect(() => {
    if (!active) {
      return;
    }
    const started = Date.now();
    const timer = setInterval(() => setMs(Date.now() - started), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const label = active ? formatTutorElapsed(ms) : null;
  return label ? (
    <span className="tabular-nums opacity-80">{label}</span>
  ) : null;
}

function currentWork(
  pending: PendingKind | null,
  rewriting: boolean,
  remaining: number,
): TutorWork {
  if (pending) {
    return { kind: pending };
  }
  if (rewriting) {
    return { kind: "rewriting", remaining: Math.max(remaining, 1) };
  }
  return { kind: "idle" };
}

export function LessonTutor({
  sessionId,
  onChanged,
}: {
  sessionId: string | null;
  onChanged: () => void;
}) {
  const rewrite = useTutorRewrite();
  const [open, setOpen] = useState(false);
  const [rewriteMode, setRewriteMode] = useState(sessionId === null);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [changes, setChanges] = useState<string[]>([]);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingKind | null>(null);

  const work = currentWork(pending, rewrite.rewriting, rewrite.remaining);
  const working = tutorIsWorking(work);
  const workMessage = tutorWorkMessage(work);
  const fabLabel = tutorFabLabel(open, work);

  const ask = (event: FormEvent) => {
    event.preventDefault();
    const question = draft.trim();
    if (!question || pending) {
      return;
    }
    const history = messages;
    setDraft("");
    setError(null);
    setProposal(null);
    setMessages((all) => [...all, { role: "learner", text: question }]);
    setPending(rewriteMode || !sessionId ? "proposing" : "asking");
    void (async () => {
      let refresh = false;
      try {
        if (rewriteMode || !sessionId) {
          const result = await waitForTutor(
            proposeTutorRefactor({
              request: question,
              history,
            }),
          );
          if (!result.ok) {
            setError(result.error);
            return;
          }
          setMessages((all) => [
            ...all,
            { role: "tutor", text: result.value.reply },
          ]);
          if (result.value.changes.length > 0 && result.value.fingerprint) {
            setProposal({
              request: question,
              fingerprint: result.value.fingerprint,
              changes: result.value.changes,
              preview: result.value.preview,
            });
          }
          return;
        }
        const result = await waitForTutor(
          askLessonTutor({
            sessionId,
            question,
            history,
          }),
        );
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
          refresh = true;
        }
      } catch (cause) {
        setError(
          cause instanceof Error && cause.message === TUTOR_TIMEOUT
            ? TUTOR_TIMEOUT
            : CONNECTION_ERROR,
        );
      } finally {
        setPending(null);
      }
      if (refresh) {
        onChanged();
      }
    })();
  };

  const confirm = (change: RefactorChange) => {
    if (!proposal || pending) {
      return;
    }
    setError(null);
    setPending("applying");
    void (async () => {
      let refresh = false;
      try {
        const result = await waitForTutor(
          applyTutorRefactor({
            request: proposal.request,
            fingerprint: proposal.fingerprint,
            change,
          }),
        );
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setProposal(null);
        setMessages((all) => [
          ...all,
          {
            role: "tutor",
            text: "The approved change is saved. Lessons that moved are being rewritten.",
          },
        ]);
        rewrite.watch(result.value.lessonIds);
        refresh = true;
      } catch (cause) {
        setError(
          cause instanceof Error && cause.message === TUTOR_TIMEOUT
            ? TUTOR_TIMEOUT
            : CONNECTION_ERROR,
        );
      } finally {
        setPending(null);
      }
      if (refresh) {
        onChanged();
      }
    })();
  };

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="lesson-tutor"
        aria-busy={working}
        className={`${PRIMARY_BUTTON} fixed right-4 bottom-4 z-30 inline-flex items-center gap-2 shadow-lg`}
        onClick={() => setOpen((value) => !value)}
      >
        {working ? <Spinner /> : null}
        {fabLabel}
        {working ? <Elapsed key={work.kind} active /> : null}
      </button>
      {open ? (
        <section
          id="lesson-tutor"
          role="dialog"
          aria-label="Lesson tutor"
          aria-busy={working}
          className="fixed right-4 bottom-20 z-30 flex max-h-[min(32rem,70vh)] w-[min(24rem,calc(100vw-2rem))] flex-col gap-3 rounded-xl border border-zinc-200 bg-background p-4 shadow-xl dark:border-zinc-800"
        >
          <header className="flex flex-col gap-1">
            <h2 className="font-semibold">Lesson tutor</h2>
            <p className={MUTED}>
              {rewriteMode
                ? "Ask to split, extract, merge or revise concepts. Nothing changes until you confirm."
                : "Ask about this lesson. The tutor will not give an answer key before the exercise is graded."}
            </p>
            {sessionId ? (
              <button
                type="button"
                className="self-start text-sm font-medium underline underline-offset-4"
                onClick={() => setRewriteMode((value) => !value)}
              >
                {rewriteMode ? "Ask about this lesson" : "Rewrite concepts"}
              </button>
            ) : null}
          </header>
          <ol
            aria-live="polite"
            className="flex min-h-24 flex-1 flex-col gap-3 overflow-y-auto"
          >
            {messages.length === 0 ? (
              <li className={MUTED}>
                {rewriteMode
                  ? "Say which topic should be its own concept, or how two concepts should merge."
                  : "Ask what a definition means, or point out something unclear."}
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
          {proposal ? (
            <div
              role="status"
              className="flex flex-col gap-2 rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-950/40"
            >
              <p className="font-medium">Confirm this change</p>
              <ul className="flex flex-col gap-1">
                {proposal.preview.map((line, i) => (
                  <li key={i}>
                    <RichText>{line}</RichText>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                {proposal.changes.map((change, i) => (
                  <button
                    key={i}
                    type="button"
                    className={PRIMARY_BUTTON}
                    disabled={Boolean(pending)}
                    onClick={() => confirm(change)}
                  >
                    Confirm {change.kind}
                  </button>
                ))}
                <button
                  type="button"
                  className={SECONDARY_BUTTON}
                  onClick={() => setProposal(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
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
          {workMessage ? (
            <p
              role="status"
              className={`${MUTED} flex items-center gap-2`}
            >
              <Spinner />
              <span>
                {workMessage} <Elapsed key={work.kind} active />
              </span>
            </p>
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
              placeholder={
                rewriteMode ? "What should change in the graph?" : "What is unclear?"
              }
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
                disabled={Boolean(pending) || !draft.trim()}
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
