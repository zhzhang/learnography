import { countWords, MAX_LESSON_WORDS } from "../llm/tasks/shared";
import { validateRichText } from "../llm/validate";
import { countSectionWords } from "./corrections";
import {
  isRunning,
  type LessonStatus,
  type StoredCards,
  toSections,
  withCorrections,
} from "./lesson";

/** A find-and-replace the tutor asks to save in one lesson section. */
export type TutorEdit = {
  section: number;
  find: string;
  replace: string;
  problem: string;
};

export type AppliedTutorEdit = TutorEdit & { before: string; after: string };

const collapse = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** True when `text` repeats a private solution or another secret of an ungraded exercise. */
export function leaksSecret(text: string, secrets: string[]): boolean {
  const haystack = collapse(text);
  return secrets.some((secret) => {
    const needle = collapse(secret);
    return needle.length >= 12 && haystack.includes(needle);
  });
}

function applyEdit(body: string, find: string, replace: string): string | null {
  const words = find.split(/\s+/).filter(Boolean);
  const pattern = words
    .map((word) => word.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&"))
    .join("\\s+");
  const matches = pattern ? [...body.matchAll(new RegExp(pattern, "g"))] : [];
  if (matches.length !== 1) {
    return null;
  }
  const [match] = matches;
  return (
    body.slice(0, match.index) +
    replace.trim() +
    body.slice(match.index + match[0].length)
  );
}

/**
 * Applies tutor edits that match once, stay valid Markdown, and keep the lesson
 * within the word limit. A skipped edit is left for the reply to mention.
 */
export function applyTutorEdits(
  cards: StoredCards,
  edits: TutorEdit[],
): { cards: StoredCards; applied: AppliedTutorEdit[] } {
  const sections = toSections(cards);
  const applied: AppliedTutorEdit[] = [];
  const maxWords = MAX_LESSON_WORDS - countWords(cards.nextPreview ?? "");

  for (const edit of edits) {
    const section = sections[edit.section];
    if (!section) {
      continue;
    }
    const next = applyEdit(section.body, edit.find, edit.replace);
    if (next === null || !next.trim() || validateRichText(next).length > 0) {
      continue;
    }
    const before = countSectionWords(sections);
    const after = before + countWords(next) - countWords(section.body);
    if (after > maxWords && after > before) {
      continue;
    }
    sections[edit.section] = { ...section, body: next };
    applied.push({ ...edit, before: section.body, after: next });
  }

  if (applied.length === 0) {
    return { cards, applied };
  }
  return {
    cards: withCorrections(
      cards,
      sections,
      applied.map(({ section, problem }) => ({ card: section, problem })),
    ),
    applied,
  };
}

/** The public secrets the tutor must not repeat before an exercise is graded. */
export function ungradedSecrets(
  exercises: {
    id: string;
    graded: boolean;
    solution: string;
    numericValue: number | null;
    correctOption: number | null;
    options: string[] | null;
  }[],
): string[] {
  return exercises.flatMap((exercise) => {
    if (exercise.graded) {
      return [];
    }
    const secrets = [exercise.solution];
    if (exercise.numericValue !== null) {
      secrets.push(String(exercise.numericValue));
    }
    if (
      exercise.correctOption !== null &&
      exercise.options?.[exercise.correctOption]
    ) {
      secrets.push(exercise.options[exercise.correctOption]);
    }
    return secrets;
  });
}

export const TUTOR_REFUSAL =
  "I cannot give the answer key or the solution before this exercise is graded. I can give a hint, or explain a definition from the lesson.";

export function tutorText(reply: string, edits: TutorEdit[]): string {
  return [reply, ...edits.flatMap(({ replace, problem }) => [replace, problem])].join(
    "\n",
  );
}

/** What the tutor FAB is waiting on. */
export type TutorWork =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "proposing" }
  | { kind: "applying" }
  | { kind: "rewriting"; remaining: number };

export const tutorIsWorking = (work: TutorWork): boolean => work.kind !== "idle";

/**
 * A rewritten lesson is still in progress while its rewrite flag is set, or
 * while a lesson the tutor just started is still generating.
 */
export function rewriteStillWorking(
  lesson: { status: LessonStatus; pendingRewrite: boolean },
  tracked: boolean,
): boolean {
  if (lesson.status === "ready" || lesson.status === "failed") {
    return false;
  }
  if (lesson.pendingRewrite) {
    return true;
  }
  return tracked && isRunning(lesson.status);
}

/** Closed FAB label. An open panel keeps "Close tutor" so the learner can hide it. */
export function tutorFabLabel(open: boolean, work: TutorWork): string {
  if (open) {
    return "Close tutor";
  }
  switch (work.kind) {
    case "idle":
      return "Ask the tutor";
    case "rewriting":
      return work.remaining === 1 ? "Rewriting lesson…" : "Rewriting lessons…";
    default:
      return "Tutor is working…";
  }
}

/** Status shown in the tutor panel while work is in progress. */
export function tutorWorkMessage(work: TutorWork): string | null {
  switch (work.kind) {
    case "idle":
      return null;
    case "asking":
      return "The tutor is answering. This can take a minute.";
    case "proposing":
      return "The tutor is drafting a change. This can take a minute.";
    case "applying":
      return "Saving the change and starting the lesson rewrite. This can take a few minutes.";
    case "rewriting":
      return work.remaining === 1
        ? "A lesson is being rewritten. This can take a few minutes."
        : `${work.remaining} lessons are being rewritten. This can take a few minutes.`;
  }
}

/** Elapsed wait, as `12s` or `1:05`. Hidden until a second has passed. */
export function formatTutorElapsed(ms: number): string | null {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 1) {
    return null;
  }
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}
