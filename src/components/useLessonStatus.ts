import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { isRunning, type LessonStatus } from "@/domain/lesson";

const POLL_MS = 2000;

/** Polls while the lesson is generated, and reloads the page data on a change. */
export function useLessonStatus(lessonId: string, status: LessonStatus) {
  const router = useRouter();
  const running = isRunning(status);

  useEffect(() => {
    if (!running) {
      return;
    }
    const controller = new AbortController();
    const timer = setInterval(async () => {
      try {
        const response = await fetch(`/api/lessons/${lessonId}/status`, {
          signal: controller.signal,
        });
        const body: { status?: LessonStatus } = await response.json();
        if (body.status && body.status !== status) {
          router.refresh();
        }
      } catch {
        // The next poll tries again.
      }
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [lessonId, running, status, router]);
}
