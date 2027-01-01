import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ConceptGraph } from "@/components/ConceptGraph";
import { StateBadge } from "@/components/StateBadge";
import { getDb } from "@/db/client";
import { getGraphMap } from "@/db/queries/graph";
import { LEARNER_CONCEPT_STATES, LEARNER_ID } from "@/domain/constants";
import { layoutGraph } from "@/lib/graph-layout";

export const metadata: Metadata = { title: "Map" };

export default function Page() {
  return (
    <main className="flex flex-1 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Map</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Each concept builds on the ones above it.
          </p>
        </div>
        <ul aria-label="Colors" className="flex flex-wrap gap-2">
          {LEARNER_CONCEPT_STATES.map((state) => (
            <li key={state}>
              <StateBadge state={state} />
            </li>
          ))}
        </ul>
      </header>
      <div className="relative min-h-96 flex-1 border-t border-zinc-200 dark:border-zinc-800">
        <Suspense fallback={<Message>Loading the map…</Message>}>
          <Graph />
        </Suspense>
      </div>
    </main>
  );
}

async function Graph() {
  await connection();
  const { nodes, edges } = await getGraphMap(getDb(), LEARNER_ID);
  if (nodes.length === 0) {
    return (
      <Message>
        The map is empty.{" "}
        <Link href="/" className="font-medium underline underline-offset-4">
          Add your first concept
        </Link>
      </Message>
    );
  }
  return <ConceptGraph {...layoutGraph(nodes, edges)} />;
}

function Message({ children }: { children: React.ReactNode }) {
  return (
    <p className="p-8 text-center text-zinc-600 dark:text-zinc-400">
      {children}
    </p>
  );
}
