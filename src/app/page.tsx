import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { SeedForm } from "@/components/SeedForm";
import { getDb } from "@/db/client";
import { listActiveGoals } from "@/db/queries/graph";
import { LEARNER_ID } from "@/domain/constants";

export default function Page() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-10 px-4 py-12">
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">
            What do you want to learn?
          </h1>
          <p className="text-zinc-600 dark:text-zinc-400">
            Name any STEM concept. You start there, and its prerequisites are
            ready if you need them.
          </p>
        </header>
        <SeedForm />
      </div>
      <Suspense fallback={null}>
        <Goals />
      </Suspense>
    </main>
  );
}

async function Goals() {
  await connection();
  const goals = await listActiveGoals(getDb(), LEARNER_ID);
  if (goals.length === 0) {
    return null;
  }
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
        Your goals
      </h2>
      <ul className="flex flex-col divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {goals.map((goal) => (
          <li key={goal.conceptId}>
            <Link
              href={`/concepts/${goal.conceptId}`}
              className="block px-4 py-3 font-medium hover:bg-zinc-50 dark:hover:bg-zinc-900"
            >
              {goal.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
