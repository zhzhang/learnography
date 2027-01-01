import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { z } from "zod";
import { RichText } from "@/components/RichText";
import { StateBadge } from "@/components/StateBadge";
import { getDb } from "@/db/client";
import {
  getConcept,
  listNeighbors,
  type Neighbor,
} from "@/db/queries/graph";
import { LEARNER_ID, type Level } from "@/domain/constants";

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

type Props = PageProps<"/concepts/[id]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const concept = await loadConcept((await params).id);
  return { title: concept?.title ?? "Concept not found" };
}

export default function Page({ params }: Props) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-10">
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
  const [prerequisites, dependents] = await Promise.all([
    listNeighbors(getDb(), concept.id, "prerequisites"),
    listNeighbors(getDb(), concept.id, "dependents"),
  ]);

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
      </header>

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
