import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { MasteryGoal } from "@/components/MasteryGoal";
import { Rewards } from "@/components/Rewards";
import { RichText } from "@/components/RichText";
import { StartLessonButton } from "@/components/StartLessonButton";
import { MUTED, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { getDb } from "@/db/client";
import { getLessonSession } from "@/db/queries/lessons";
import { getReviewSession } from "@/db/queries/motivation";
import { LEARNER_ID } from "@/domain/constants";
import { loadFinishedSession } from "@/server/session-summary";

export const metadata: Metadata = { title: "Session complete" };

type Props = PageProps<"/done/[sessionId]">;

export default function Page({ params }: Props) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-12">
      <Suspense fallback={<p className={MUTED}>Saving your session…</p>}>
        <Finished params={params} />
      </Suspense>
    </main>
  );
}

async function Finished({ params }: Pick<Props, "params">) {
  const { sessionId } = await params;
  const valid = z.uuid().safeParse(sessionId).success;
  const session = valid ? await loadFinishedSession(sessionId) : null;
  if (!session) {
    if (valid) {
      const db = getDb();
      const lesson = await getLessonSession(db, LEARNER_ID, sessionId);
      if (lesson && lesson.completedAt === null) {
        redirect(`/learn/${sessionId}`);
      }
      const review = await getReviewSession(db, LEARNER_ID, sessionId);
      if (review && review.completedAt === null) {
        redirect(`/review/${sessionId}`);
      }
    }
    notFound();
  }
  const { lesson, summary } = session;
  if (lesson?.kind === "detour") {
    // A side quest ends on its own page, next to the way back.
    redirect(`/learn/${sessionId}`);
  }
  const { mastery } = summary;
  const state = lesson?.state;
  const hasNext =
    mastery !== null && mastery.lessonsDone < mastery.lessonsPlanned;
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          {lesson ? "Lesson complete" : "Review complete"}
        </h1>
        {lesson ? (
          <div className="text-zinc-600 dark:text-zinc-400">
            <RichText>{`**${lesson.title}.** ${lesson.objective}`}</RichText>
          </div>
        ) : (
          <p className="text-zinc-600 dark:text-zinc-400">
            That counts as today&apos;s session.
          </p>
        )}
      </header>

      <section
        aria-label="What you earned"
        className="rounded-xl border border-emerald-500 bg-emerald-50 p-5 dark:border-emerald-700 dark:bg-emerald-950/40"
      >
        <Rewards summary={summary} />
      </section>

      {state === "mastered" ? (
        <p className="font-medium text-emerald-800 dark:text-emerald-300">
          You have mastered this concept. It comes back in short reviews.
        </p>
      ) : mastery ? (
        <MasteryGoal mastery={mastery} />
      ) : null}

      <div className="flex flex-wrap items-start gap-3">
        {lesson && hasNext ? (
          <StartLessonButton
            conceptId={lesson.conceptId}
            label="Next lesson"
            planned
          />
        ) : null}
        <Link href="/" className={hasNext ? SECONDARY_BUTTON : PRIMARY_BUTTON}>
          Done for now
        </Link>
        {lesson ? (
          <Link
            href={`/concepts/${lesson.conceptId}`}
            className={SECONDARY_BUTTON}
          >
            {hasNext || state === "mastered" ? "Open the concept" : "Practice more"}
          </Link>
        ) : null}
      </div>
    </>
  );
}
