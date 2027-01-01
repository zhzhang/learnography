"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type ReactNode,
  useRef,
  useState,
  useTransition,
} from "react";
import { ExerciseCard } from "@/components/ExerciseCard";
import { RichText, RichTextBlock } from "@/components/RichText";
import { StartLessonButton } from "@/components/StartLessonButton";
import {
  CONNECTION_ERROR,
  ERROR_BOX,
  MUTED,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
} from "@/components/ui";
import { useLessonStatus } from "@/components/useLessonStatus";
import type { ExerciseView } from "@/db/queries/exercises";
import { type ExerciseProgress, NO_PROGRESS } from "@/domain/grading";
import {
  type Correction,
  lastStep,
  moveStep,
  stepAt,
  stepOfSection,
  type StoredCards,
} from "@/domain/lesson";
import {
  completeLesson,
  retryLesson,
  saveProgress,
} from "@/server/actions/lessons";
import type { LessonView } from "@/server/lesson-view";

export function LessonPlayer({ view }: { view: LessonView }) {
  const { concept, objective, cards, status, lessonId } = view;
  useLessonStatus(lessonId, status);

  return (
    <>
      <header className="flex flex-col gap-1">
        <Link
          href={`/concepts/${concept.id}`}
          className="self-start text-sm text-zinc-600 underline-offset-4 hover:underline dark:text-zinc-400"
        >
          {concept.title}
        </Link>
        <h1 className="text-xl font-semibold tracking-tight">
          <RichText>{objective}</RichText>
        </h1>
      </header>
      {cards ? (
        <Steps view={view} cards={cards} />
      ) : status === "failed" || status === "planned" ? (
        <Failed lessonId={lessonId}>
          This lesson could not be written. Nothing is lost.
        </Failed>
      ) : (
        <Waiting>
          Writing your lesson. The first cards usually take a minute.
        </Waiting>
      )}
    </>
  );
}

function Steps({ view, cards }: { view: LessonView; cards: StoredCards }) {
  const { exercises, status, sessionId, lessonId } = view;
  const cardCount = cards.cards.length;
  const last = lastStep(cardCount);

  const [step, setStep] = useState(Math.min(view.currentStep, last));
  const [completed, setCompleted] = useState(view.completed);
  /** Results of this visit. They are newer than the ones in the page data. */
  const [results, setResults] = useState<Record<string, ExerciseProgress>>({});
  const [unsaved, setUnsaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finishing, startFinishing] = useTransition();
  const topRef = useRef<HTMLDivElement>(null);

  // The verifier can correct a card that the learner has already read.
  const { corrections } = cards;
  const [known, setKnown] = useState({
    count: corrections.length,
    missed: [] as Correction[],
  });
  if (corrections.length !== known.count) {
    setKnown({
      count: corrections.length,
      missed: corrections
        .slice(known.count)
        .filter(({ section }) => stepOfSection(section, cardCount) <= step),
    });
  }

  const progressOf = (id: string) =>
    results[id] ?? view.progress[id] ?? NO_PROGRESS;
  const attempted = ({ id }: ExerciseView) => progressOf(id).attempts > 0;
  const quickChecks = exercises.filter(({ afterCard }) => afterCard !== null);
  const checkCards = quickChecks.map(({ afterCard }) => afterCard!);

  const current = stepAt(step, cardCount);
  const shown =
    current.kind === "checks"
      ? quickChecks.filter(({ afterCard }) => afterCard === current.card)
      : current.kind === "core"
        ? exercises
        : [];
  const canContinue =
    shown.every(attempted) && (current.kind !== "core" || status === "ready");

  async function save(target: number) {
    try {
      const result = await saveProgress({ sessionId, step: target });
      setUnsaved(!result.ok);
    } catch {
      setUnsaved(true);
    }
  }

  function goTo(target: number) {
    setStep(target);
    setError(null);
    if (!completed) {
      void save(target);
    }
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0 });
      topRef.current?.focus({ preventScroll: true });
    });
  }

  const finish = () =>
    startFinishing(async () => {
      setError(null);
      try {
        const result = await completeLesson(sessionId);
        if (result.ok) {
          setCompleted(true);
        } else {
          setError(result.error);
        }
      } catch {
        setError(CONNECTION_ERROR);
      }
    });

  const exerciseCard = (exercise: ExerciseView) => (
    <ExerciseCard
      key={exercise.id}
      exercise={exercise}
      label={exercise.afterCard === null ? "Core exercise" : "Quick check"}
      progress={progressOf(exercise.id)}
      onProgress={(progress) =>
        setResults((all) => ({ ...all, [exercise.id]: progress }))
      }
    />
  );

  return (
    <>
      <div
        role="progressbar"
        aria-label="Lesson progress"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={step}
        className="h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
      >
        <div
          className="h-full rounded-full bg-emerald-500 transition-[width]"
          style={{ width: `${(step / last) * 100}%` }}
        />
      </div>

      {known.missed.length > 0 ? (
        <CorrectionNotice
          missed={known.missed}
          cardCount={cardCount}
          onOpen={goTo}
          onClose={() => setKnown({ ...known, missed: [] })}
        />
      ) : null}

      <div
        ref={topRef}
        tabIndex={-1}
        aria-live="polite"
        className="flex flex-col gap-6 outline-none"
      >
        {current.kind === "hook" ? (
          <Section title="Why this matters" cards={cards} index={0}>
            {cards.hook}
          </Section>
        ) : null}
        {current.kind === "card" ? (
          <Section
            title={cards.cards[current.card].title}
            cards={cards}
            index={current.card + 1}
          >
            {cards.cards[current.card].body}
          </Section>
        ) : null}
        {current.kind === "checks" ? shown.map(exerciseCard) : null}
        {current.kind === "core" ? (
          status === "ready" ? (
            <CoreStep
              exercises={exercises}
              attempted={attempted}
              render={exerciseCard}
            />
          ) : status === "failed" ? (
            <Failed lessonId={lessonId}>
              The exercises for this lesson could not be prepared. Your place is
              saved, and you can read the cards again in the meantime.
            </Failed>
          ) : (
            <Waiting>
              The exercises are being written and checked by a second model.
              They appear here when they are ready.
            </Waiting>
          )
        ) : null}
        {current.kind === "recap" ? (
          <>
            <Section title="Recap" cards={cards} index={cardCount + 1}>
              {cards.recap}
            </Section>
            {cards.nextPreview ? (
              <div className="text-zinc-600 dark:text-zinc-400">
                <RichText>{cards.nextPreview}</RichText>
              </div>
            ) : null}
            {completed ? (
              <Completed view={view} onRestart={() => goTo(0)} />
            ) : null}
          </>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className={ERROR_BOX}>
          {error}
        </p>
      ) : null}
      {unsaved ? (
        <div role="alert" className={`${ERROR_BOX} flex items-center gap-4`}>
          <p>Your place in the lesson is not saved.</p>
          <button
            type="button"
            className="font-medium underline underline-offset-4"
            onClick={() => void save(step)}
          >
            Save again
          </button>
        </div>
      ) : null}

      <nav
        aria-label="Lesson steps"
        className="flex items-center justify-between gap-4"
      >
        <button
          type="button"
          className={SECONDARY_BUTTON}
          disabled={step === 0}
          onClick={() => goTo(moveStep(step, -1, cardCount, checkCards))}
        >
          Back
        </button>
        {current.kind !== "recap" ? (
          <button
            type="button"
            className={PRIMARY_BUTTON}
            disabled={!canContinue}
            onClick={() => goTo(moveStep(step, 1, cardCount, checkCards))}
          >
            Continue
          </button>
        ) : completed ? null : (
          <button
            type="button"
            className={PRIMARY_BUTTON}
            disabled={finishing}
            onClick={finish}
          >
            Finish lesson
          </button>
        )}
      </nav>
    </>
  );
}

/** `index` counts the hook, the cards and the recap, like a correction does. */
function Section({
  title,
  cards,
  index,
  children,
}: {
  title: string;
  cards: StoredCards;
  index: number;
  children: string;
}) {
  const corrections = cards.corrections.filter((c) => c.section === index);
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-2xl font-semibold tracking-tight">
        <RichText>{title}</RichText>
      </h2>
      <div className="text-lg">
        <RichTextBlock>{children}</RichTextBlock>
      </div>
      {corrections.map(({ problem }, i) => (
        <div
          key={i}
          className="rounded-lg bg-sky-50 p-3 text-sm dark:bg-sky-950/40"
        >
          <p className="font-medium">Corrected after a check</p>
          <RichText>{problem}</RichText>
        </div>
      ))}
    </section>
  );
}

/** Also shows the quick checks that were not ready when their card was read. */
function CoreStep({
  exercises,
  attempted,
  render,
}: {
  exercises: ExerciseView[];
  attempted: (exercise: ExerciseView) => boolean;
  render: (exercise: ExerciseView) => ReactNode;
}) {
  // Fixed on arrival, so that a check stays in place once it is answered.
  const [shown] = useState(() =>
    exercises.filter((e) => e.afterCard === null || !attempted(e)),
  );
  return <>{shown.map(render)}</>;
}

function CorrectionNotice({
  missed,
  cardCount,
  onOpen,
  onClose,
}: {
  missed: Correction[];
  cardCount: number;
  onOpen: (step: number) => void;
  onClose: () => void;
}) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-lg bg-sky-50 p-4 text-sm dark:bg-sky-950/40"
    >
      <p className="font-medium">
        The check found a mistake or a gap in something you have read. It is
        fixed now.
      </p>
      <ul className="flex flex-col gap-2">
        {missed.map(({ section, problem }, i) => (
          <li key={i} className="flex flex-col items-start gap-1">
            <RichText>{problem}</RichText>
            <button
              type="button"
              className="font-medium underline underline-offset-4"
              onClick={() => onOpen(stepOfSection(section, cardCount))}
            >
              {section === 0 ? "Open the introduction" : `Open card ${section}`}
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className={`${SECONDARY_BUTTON} self-start`}
        onClick={onClose}
      >
        Close
      </button>
    </div>
  );
}

function Completed({
  view,
  onRestart,
}: {
  view: LessonView;
  onRestart: () => void;
}) {
  return (
    <section
      aria-label="Lesson complete"
      className="flex flex-col gap-4 rounded-xl border border-emerald-500 bg-emerald-50 p-5 dark:border-emerald-700 dark:bg-emerald-950/40"
    >
      <h2 className="font-semibold">Lesson complete</h2>
      {view.hasNext ? (
        <StartLessonButton
          conceptId={view.concept.id}
          label="Next lesson"
          planned
        />
      ) : (
        <p>You have completed every lesson on this concept.</p>
      )}
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium">
        <Link
          href={`/concepts/${view.concept.id}`}
          className="underline underline-offset-4"
        >
          Back to {view.concept.title}
        </Link>
        <button
          type="button"
          className="underline underline-offset-4"
          onClick={onRestart}
        >
          Read from the start
        </button>
      </div>
    </section>
  );
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-xl border border-dashed border-zinc-300 p-6 dark:border-zinc-700"
    >
      <div
        aria-hidden
        className="h-1.5 w-24 animate-pulse rounded-full bg-zinc-400 motion-reduce:animate-none dark:bg-zinc-600"
      />
      <p className="text-zinc-700 dark:text-zinc-300">{children}</p>
    </div>
  );
}

function Failed({
  lessonId,
  children,
}: {
  lessonId: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const retry = () =>
    startTransition(async () => {
      setError(null);
      try {
        const result = await retryLesson(lessonId);
        if (result.ok) {
          router.refresh();
        } else {
          setError(result.error);
        }
      } catch {
        setError(CONNECTION_ERROR);
      }
    });

  return (
    <div className="flex flex-col items-start gap-4 rounded-xl border border-amber-400 bg-amber-50 p-5 dark:border-amber-700 dark:bg-amber-950/40">
      <p role="alert">{children}</p>
      <button
        type="button"
        className={PRIMARY_BUTTON}
        disabled={pending}
        onClick={retry}
      >
        Retry
      </button>
      {error ? <p className={MUTED}>{error}</p> : null}
    </div>
  );
}
