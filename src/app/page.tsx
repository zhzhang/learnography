import Link from "next/link";
import { connection } from "next/server";
import { type ReactNode, Suspense } from "react";
import { RichText } from "@/components/RichText";
import { SeedForm } from "@/components/SeedForm";
import { StartLessonButton } from "@/components/StartLessonButton";
import { StartReviewButton } from "@/components/StartReviewButton";
import { StateBadge } from "@/components/StateBadge";
import { StreakPanel } from "@/components/StreakPanel";
import { MUTED, PRIMARY_BUTTON } from "@/components/ui";
import { type ContinueTarget, type HomeView, loadHome } from "@/server/home";

export default function Page() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-10 px-4 py-10">
      <Suspense fallback={<p className={MUTED}>Loading…</p>}>
        <Home />
      </Suspense>
    </main>
  );
}

async function Home() {
  await connection();
  const { target, streak, xp, review, goals } = await loadHome();
  const isNew = target === null && xp === 0;
  return (
    <>
      {isNew ? null : <StreakPanel streak={streak} xp={xp} />}
      {target ? <Continue target={target} /> : null}
      {target?.kind === "review" ? null : (
        <Review review={review} doneToday={streak.doneToday} />
      )}
      <section className="flex flex-col gap-5">
        {target ? (
          <h2 className="text-lg font-semibold">Learn something new</h2>
        ) : (
          <header className="flex flex-col gap-2">
            <h1 className="text-3xl font-semibold tracking-tight">
              What do you want to learn?
            </h1>
            <p className="text-zinc-600 dark:text-zinc-400">
              Name any STEM concept. You start there, and its prerequisites are
              ready if you need them.
            </p>
          </header>
        )}
        <SeedForm quiet={target !== null} />
      </section>
      <Goals goals={goals} />
    </>
  );
}

function Continue({ target }: { target: ContinueTarget }) {
  switch (target.kind) {
    case "lesson":
      return (
        <ContinueCard
          eyebrow={target.isSideQuest ? "Side quest" : "You were here"}
          title={target.title}
          detail={target.place}
          button={
            <Link href={target.href} className={PRIMARY_BUTTON}>
              Continue
            </Link>
          }
        >
          <RichText>{target.objective}</RichText>
        </ContinueCard>
      );
    case "start":
      return (
        <ContinueCard
          eyebrow={target.planned ? "Next lesson" : "First lesson"}
          title={target.title}
          button={
            <StartLessonButton
              conceptId={target.conceptId}
              label="Continue"
              planned={target.planned}
            />
          }
        />
      );
    case "practice":
      return (
        <ContinueCard
          eyebrow="Practice"
          title={target.title}
          button={
            <Link href={target.href} className={PRIMARY_BUTTON}>
              Continue
            </Link>
          }
        >
          {target.returning
            ? "The side quest is over. The exercise is waiting."
            : "The lessons are done. Exercises are what is left to master it."}
        </ContinueCard>
      );
    case "review":
      return (
        <ContinueCard
          eyebrow="2-minute review"
          title="Keep what you have mastered"
          button={<StartReviewButton label="Continue" primary />}
        />
      );
  }
}

function ContinueCard({
  eyebrow,
  title,
  detail,
  button,
  children,
}: {
  eyebrow: string;
  title: string;
  detail?: string;
  button: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label="Continue"
      className="flex flex-col items-start gap-5 rounded-2xl border border-zinc-300 p-6 shadow-sm dark:border-zinc-700"
    >
      <div className="flex flex-col gap-1.5">
        <p className={MUTED}>
          {eyebrow}
          {detail ? ` · ${detail}` : ""}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {children ? (
          <div className="text-zinc-700 dark:text-zinc-300">{children}</div>
        ) : null}
      </div>
      {button}
    </section>
  );
}

/** Offered when cards are due, or when a short session would save the day. */
function Review({
  review: { due, available },
  doneToday,
}: {
  review: HomeView["review"];
  doneToday: boolean;
}) {
  if (due === 0 && (doneToday || available === 0)) {
    return null;
  }
  return (
    <section
      aria-label="Review"
      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200 px-5 py-4 dark:border-zinc-800"
    >
      <div>
        <h2 className="font-medium">
          {due > 0
            ? `${due} ${due === 1 ? "concept is" : "concepts are"} ready for a review`
            : "Not a day for a lesson?"}
        </h2>
        <p className={MUTED}>
          {doneToday
            ? "It takes about two minutes."
            : "A 2-minute review counts as today's session."}
        </p>
      </div>
      <StartReviewButton label="Review" />
    </section>
  );
}

function Goals({ goals }: { goals: HomeView["goals"] }) {
  if (goals.length === 0) {
    return null;
  }
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Your goals</h2>
      <ul className="flex flex-col divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {goals.map((goal) => (
          <li key={goal.conceptId}>
            <Link
              href={`/concepts/${goal.conceptId}`}
              className="flex items-center justify-between gap-4 px-4 py-3 font-medium hover:bg-zinc-50 dark:hover:bg-zinc-900"
            >
              {goal.title}
              <StateBadge state={goal.state} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
