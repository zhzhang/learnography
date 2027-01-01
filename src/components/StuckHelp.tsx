"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useState,
  useTransition,
} from "react";
import { LeaveSideQuest } from "@/components/LeaveSideQuest";
import { RichText, RichTextBlock } from "@/components/RichText";
import {
  CONNECTION_ERROR,
  ERROR_BOX,
  MUTED,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  TEXT_FIELD,
} from "@/components/ui";
import type { HelpView } from "@/domain/stuck";
import { retryNewVersion } from "@/server/actions/stuck";

const POLL_MS = 3000;

/** What the app found out about a learner who is stuck on an exercise. */
export function StuckHelp({
  help,
  onLook,
}: {
  help: HelpView;
  /** Looks for what is missing. */
  onLook: () => void;
}) {
  switch (help.kind) {
    case "needed":
      return (
        <Panel title="Two tries did not work out">
          <p>The app can look at your answers and find what is missing.</p>
          <button type="button" className={PRIMARY_BUTTON} onClick={onLook}>
            Find what is missing
          </button>
        </Panel>
      );
    case "slip":
      return (
        <Panel title="You are close">
          <RichTextBlock>{help.gap}</RichTextBlock>
          <p className={MUTED}>Correct your answer and try again.</p>
        </Panel>
      );
    case "explained":
      return (
        <Panel title={help.explanation.title}>
          <RichTextBlock>{help.explanation.body}</RichTextBlock>
          <p className={MUTED}>Then try the exercise again.</p>
        </Panel>
      );
    case "detour":
      return (
        <Panel title={`Side quest: ${help.concept}`}>
          <div>
            <RichText>{help.gap}</RichText>
          </div>
          <p className={MUTED}>
            One short lesson, aimed at this exercise. The exercise waits here,
            and you come back to a new version of it.
          </p>
          <div className="flex flex-wrap items-start gap-3">
            {help.sessionId ? (
              <Link href={`/learn/${help.sessionId}`} className={PRIMARY_BUTTON}>
                Go to the side quest
              </Link>
            ) : null}
            <LeaveSideQuest detourId={help.detourId} />
          </div>
        </Panel>
      );
    case "variant":
      return <NewVersion detourId={help.detourId} writing={help.writing} />;
  }
}

function NewVersion({
  detourId,
  writing,
}: {
  detourId: string;
  writing: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!writing) {
      return;
    }
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [writing, router]);

  if (writing) {
    return (
      <Panel title="Welcome back">
        <p>
          A new version of this exercise is being written and checked. It
          appears here when it is ready.
        </p>
      </Panel>
    );
  }

  const retry = () =>
    startTransition(async () => {
      setError(null);
      try {
        const result = await retryNewVersion(detourId);
        if (!result.ok) {
          setError(result.error);
        }
      } catch {
        setError(CONNECTION_ERROR);
      }
    });
  return (
    <Panel title="Welcome back">
      <p>
        The new version of this exercise could not be written. Write it again,
        or answer this one.
      </p>
      <button
        type="button"
        className={SECONDARY_BUTTON}
        disabled={pending}
        onClick={retry}
      >
        Write the new version again
      </button>
      {error ? (
        <p role="alert" className={ERROR_BOX}>
          {error}
        </p>
      ) : null}
    </Panel>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label="Help"
      className="flex flex-col items-start gap-4 rounded-xl border border-sky-300 bg-sky-50 p-4 dark:border-sky-800 dark:bg-sky-950/40"
    >
      <h3 className="font-semibold">
        <RichText>{title}</RichText>
      </h3>
      {children}
    </section>
  );
}

export function StuckForm({
  onAsk,
  onCancel,
}: {
  onAsk: (note: string) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState("");

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onAsk(note);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <label className="flex flex-col gap-2 text-sm font-medium">
        What is unclear? (optional)
        <textarea
          autoFocus
          className={`${TEXT_FIELD} min-h-20 font-normal`}
          value={note}
          maxLength={1000}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <p className={MUTED}>The app also reads what you have written so far.</p>
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={PRIMARY_BUTTON}>
          Get help
        </button>
        <button type="button" className={SECONDARY_BUTTON} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
