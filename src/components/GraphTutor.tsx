"use client";

import { usePathname, useRouter } from "next/navigation";
import { LessonTutor } from "@/components/LessonTutor";

/** Tutor FAB for pages that are not a lesson. Lesson pages keep their own tutor. */
export function GraphTutor() {
  const path = usePathname();
  const router = useRouter();
  if (path.startsWith("/learn/")) {
    return null;
  }
  return <LessonTutor sessionId={null} onChanged={() => router.refresh()} />;
}
