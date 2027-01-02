import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { cache, Suspense } from "react";
import { z } from "zod";
import { MasteryGoal } from "@/components/MasteryGoal";
import { PracticeSection } from "@/components/PracticeSection";
import { RichText } from "@/components/RichText";
import { StartLessonButton } from "@/components/StartLessonButton";
import { StateBadge } from "@/components/StateBadge";
import { MUTED } from "@/components/ui";
import { getDb } from "@/db/client";
import { getProgress, listAddedExercises } from "@/db/queries/exercises";
import {
  getConcept,
  listNeighbors,
  type Neighbor,
} from "@/db/queries/graph";
import {
  getLearner,
  type LessonSummary,
  listLessonSummaries,
} from "@/db/queries/lessons";
import { getMastery } from "@/db/queries/motivation";
import { LEARNER_ID, type Level } from "@/domain/constants";
import { learningDay } from "@/domain/day";
import { currentVersions } from "@/domain/stuck";
import { resumePendingRewrites } from "@/server/refactor";

const LEVEL_LABELS: Record<Level, string> = {
  middle: "Middle school",
  high: "High school",
  undergrad: "Undergraduate",
  grad: "Graduate",
  postgrad: "Postgraduate",
};

// Cached for one request, because the metadata and the page both need it.
const loadConcept = cache(async (id: string) =>
  z.uuid().safeParse(id).success ? getConcept(getDb(), LEARNER_ID, id) : null,
);

const formatDay = (date: Date, timezone: string) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(learningDay(date, timezone)),
  );

type Props = PageProps<"/concepts/[id]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const concept = await loadConcept((await params).id);
  return { title: concept?.title ?? "Concept not found" };
}

export default function Page({ params }: Props) {
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-2xl flex-1 flex-col gap-8 px-4 py-10">
      <Suspense
        fallback={
          <p className="text-zinc-600 dark:text-zinc-400">
            Loading the concept…
          </p>
        }
      >
        <ConceptDetails params={params} />
      </Suspense>
    </main>
  );
}

async function ConceptDetails({ params }: Pick<Props, "params">) {
  const concept = await loadConcept((await params).id);
  if (!concept) {
    notFound();
  }
  // A refresh during apply can leave lessons waiting. Opening the page starts them.
  after(() => resumePendingRewrites());
  const db = getDb();
  const [prerequisites, dependents, lessons, practice, mastery, learner] =
    await Promise.all([
      listNeighbors(db, concept.id, "prerequisites"),
      listNeighbors(db, concept.id, "dependents"),
      listLessonSummaries(db, LEARNER_ID, concept.id),
      listAddedExercises(db, concept.id),
      getMastery(db, LEARNER_ID, concept.id),
      getLearner(db, LEARNER_ID),
    ]);
  const progress = await getProgress(
    db,
    LEARNER_ID,
    practice.map(({ id }) => id),
  );

  return (
    <>
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
          <StateBadge state={concept.state} />
          <span>{LEVEL_LABELS[concept.level]}</span>
          <span aria-hidden>·</span>
          <span className="first-letter:uppercase">{concept.domain}</span>
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">
          {concept.title}
        </h1>
        {concept.aliases.length > 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Also called {concept.aliases.join(", ")}
          </p>
        ) : null}
        <div className="text-lg leading-relaxed">
          <RichText>{concept.summary}</RichText>
        </div>
        {concept.state === "learning" ? (
          <MasteryGoal mastery={mastery} />
        ) : concept.dueAt ? (
          <p className={MUTED}>
            Next review: {formatDay(concept.dueAt, learner.timezone)}
          </p>
        ) : null}
      </header>

      <Lessons conceptId={concept.id} lessons={lessons} />

      <PracticeSection
        conceptId={concept.id}
        exercises={currentVersions(practice, progress)}
        progress={progress}
      />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Builds on</h2>
        {prerequisites.length > 0 ? (
          <NeighborList neighbors={prerequisites} />
        ) : (
          <p className="text-zinc-600 dark:text-zinc-400">
            {concept.foundational
              ? "This is a foundation. The map does not go further up from here."
              : concept.expandedAt
                ? "No prerequisites were found."
                : "Its prerequisites are added when you need them."}
          </p>
        )}
      </section>

      {dependents.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Leads to</h2>
          <NeighborList neighbors={dependents} />
        </section>
      ) : null}
    </>
  );
}

function Lessons({
  conceptId,
  lessons,
}: {
  conceptId: string;
  lessons: LessonSummary[];
}) {
  const next = lessons.find(({ completed }) => !completed);
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">Lessons</h2>
      {lessons.length > 0 ? (
        <ol className="flex flex-col divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {lessons.map((lesson) => (
            <li key={lesson.id} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <RichText>{lesson.objective}</RichText>
              </div>
              {lesson.completed && lesson.sessionId ? (
                <Link
                  href={`/learn/${lesson.sessionId}`}
                  className="shrink-0 text-sm font-medium underline-offset-4 hover:underline"
                >
                  Done · Open
                </Link>
              ) : lesson.sessionId ? (
                <span className="shrink-0 text-sm text-zinc-600 dark:text-zinc-400">
                  Started
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
      {lessons.length === 0 || next ? (
        <StartLessonButton
          conceptId={conceptId}
          planned={lessons.length > 0}
          label={
            lessons.length === 0
              ? "Start learning"
              : next?.sessionId
                ? "Continue the lesson"
                : "Start the next lesson"
          }
        />
      ) : (
        <p className="text-zinc-600 dark:text-zinc-400">
          You have completed every lesson on this concept.
        </p>
      )}
    </section>
  );
}

function NeighborList({ neighbors }: { neighbors: Neighbor[] }) {
  return (
    <ul className="flex flex-col divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
      {neighbors.map((neighbor) => (
        <li key={neighbor.id} className="flex flex-col gap-1 px-4 py-3">
          <Link
            href={`/concepts/${neighbor.id}`}
            className="self-start font-medium underline-offset-4 hover:underline"
          >
            {neighbor.title}
          </Link>
          <div className="text-sm text-zinc-600 dark:text-zinc-400">
            <RichText>{neighbor.reason}</RichText>
          </div>
        </li>
      ))}
    </ul>
  );
}
