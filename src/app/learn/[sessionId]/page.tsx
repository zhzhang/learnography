import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { z } from "zod";
import { LessonPlayer } from "@/components/LessonPlayer";
import { loadLessonView } from "@/server/lesson-view";

// Cached for one request, because the metadata and the page both need it.
const loadView = cache(async (id: string) =>
  z.uuid().safeParse(id).success ? loadLessonView(id) : null,
);

type Props = PageProps<"/learn/[sessionId]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const view = await loadView((await params).sessionId);
  return { title: view ? `Lesson: ${view.concept.title}` : "Lesson not found" };
}

export default function Page({ params }: Props) {
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <Suspense
        fallback={
          <p className="text-zinc-600 dark:text-zinc-400">Loading the lesson…</p>
        }
      >
        <Lesson params={params} />
      </Suspense>
    </main>
  );
}

async function Lesson({ params }: Pick<Props, "params">) {
  const view = await loadView((await params).sessionId);
  if (!view) {
    notFound();
  }
  // A new version of the core exercise starts the player again, at the step that
  // the server has set. Next.js keeps the state of a page that the learner left.
  const replaced = view.exercises.find((e) => e.variantOfId)?.variantOfId;
  return (
    <LessonPlayer key={`${view.sessionId}:${replaced ?? ""}`} view={view} />
  );
}
