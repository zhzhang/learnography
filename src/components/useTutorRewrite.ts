import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

const POLL_MS = 2000;
const STORAGE_KEY = "learnography.tutor.rewriteLessons";

type RewriteState = { rewriting: boolean; remaining: number };

const idle: RewriteState = { rewriting: false, remaining: 0 };

function readTracked(): string[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function writeTracked(ids: string[]) {
  if (ids.length === 0) {
    sessionStorage.removeItem(STORAGE_KEY);
    return;
  }
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
}

/** Polls while a concept rewrite is still regenerating lessons. */
export function useTutorRewrite() {
  const router = useRouter();
  const [state, setState] = useState<RewriteState>(idle);
  const tracked = useRef<string[]>([]);
  const wasRewriting = useRef(false);

  const poll = useCallback(async () => {
    const ids = tracked.current;
    const query = ids.length > 0 ? `?ids=${ids.join(",")}` : "";
    try {
      const response = await fetch(`/api/tutor/rewrites${query}`);
      const body: {
        rewriting?: boolean;
        remaining?: number;
        lessonIds?: string[];
      } = await response.json();
      if (!response.ok) {
        return;
      }
      const rewriting = Boolean(body.rewriting);
      const remaining = typeof body.remaining === "number" ? body.remaining : 0;
      if (!rewriting) {
        tracked.current = [];
        writeTracked([]);
      } else if (Array.isArray(body.lessonIds)) {
        tracked.current = [
          ...new Set([...tracked.current, ...body.lessonIds]),
        ];
        writeTracked(tracked.current);
      }
      setState({ rewriting, remaining });
    } catch {
      // The next poll tries again.
    }
  }, []);

  const watch = useCallback(
    (ids: string[]) => {
      tracked.current = [...new Set([...tracked.current, ...ids])];
      writeTracked(tracked.current);
      if (tracked.current.length > 0) {
        setState((current) => ({
          rewriting: true,
          remaining: Math.max(current.remaining, tracked.current.length),
        }));
      }
      void poll();
    },
    [poll],
  );

  useEffect(() => {
    tracked.current = readTracked();
    void poll();
  }, [poll]);

  useEffect(() => {
    if (!state.rewriting) {
      return;
    }
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(timer);
  }, [poll, state.rewriting]);

  useEffect(() => {
    if (wasRewriting.current && !state.rewriting) {
      router.refresh();
    }
    wasRewriting.current = state.rewriting;
  }, [router, state.rewriting]);

  return { ...state, watch };
}
