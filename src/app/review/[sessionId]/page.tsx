import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { ReviewCard } from "@/components/ReviewCard";
import { MUTED, PRIMARY_BUTTON } from "@/components/ui";
import { loadReviewView } from "@/server/reviews";

export const metadata: Metadata = { title: "Review" };

type Props = PageProps<"/review/[sessionId]">;

export default function Page({ params }: Props) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8">
      <h1 className="text-xl font-semibold tracking-tight">2-minute review</h1>
      <Suspense fallback={<p className={MUTED}>Loading the review…</p>}>
        <Review params={params} />
      </Suspense>
    </main>
  );
}

async function Review({ params }: Pick<Props, "params">) {
  const { sessionId } = await params;
  const view = z.uuid().safeParse(sessionId).success
    ? await loadReviewView(sessionId)
    : null;
  if (!view) {
    notFound();
  }
  if (view.completed) {
    redirect(`/done/${sessionId}`);
  }
  const { item, done, total } = view;
  if (!item) {
    return (
      <div className="flex flex-col items-start gap-4">
        <p>There is nothing left to review today.</p>
        <Link href="/" className={PRIMARY_BUTTON}>
          Go to the home page
        </Link>
      </div>
    );
  }
  return (
    <>
      <p className={MUTED}>
        Card {done + 1} of {total}
      </p>
      <ReviewCard
        key={`${item.conceptId}:${item.reps}`}
        sessionId={sessionId}
        item={item}
      />
    </>
  );
}
