import { countWords, MAX_LESSON_WORDS } from "../llm/tasks/shared";
import { validateRichText } from "../llm/validate";
import { countSectionWords } from "./corrections";
import { type StoredCards, toSections, withCorrections } from "./lesson";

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
