import {
  applyFindings,
  countSectionWords,
  type SkippedFinding,
} from "../domain/corrections";
import {
  type Section,
  type StoredCards,
  toSections,
  withCorrections,
} from "../domain/lesson";
import { LlmOutputError, type runTask } from "../llm/run";
import type { TaskInput, TaskOutput } from "../llm/tasks";
import { countWords, MAX_LESSON_WORDS } from "../llm/tasks/shared";
import type { Finding } from "../llm/tasks/verify-cards";

type Run = typeof runTask;
type Lesson = Pick<
  TaskInput<"verifyCards">,
  "concept" | "prerequisites" | "objective" | "earlierObjectives"
>;

/** A claim that the checklist calls false also needs a finding. */
export function listFindings({
  checklist,
  findings,
}: TaskOutput<"verifyCards">): Finding[] {
  const isFalse = (card: number) =>
    findings.some((f) => f.card === card && f.kind === "false");
  return [
    ...findings,
    ...checklist.claims
      .filter(({ status, card }) => status === "false" && !isFalse(card))
      .map(({ claim, card }) => ({
        card,
        kind: "false" as const,
        subject: claim,
        impact: "",
        blocks: true,
        problem: "A statement in this part was not correct.",
        edits: [],
      })),
  ];
}

/** Without the preview, which the verifier does not see. */
export const sectionLimit = ({ nextPreview }: StoredCards): number =>
  MAX_LESSON_WORDS - countWords(nextPreview ?? "");

/**
 * Has the verifier check the cards, and applies what must be fixed. Problems with
 * the corrections never fail a correct lesson:
 *
 * 1. Small edits, as long as they fit in the word limit.
 * 2. One rewrite of the sections whose edits cannot be used.
 * 3. If that fails too, a false statement is fixed beyond the word limit, and
 *    other gaps are logged and left.
 *
 * Only a false statement that nothing could fix throws. Returns null when
 * `onProgress` stopped the work.
 */
export async function correctCards(
  lesson: Lesson,
  cards: StoredCards,
  run: Run,
  onProgress: () => Promise<boolean> = async () => true,
): Promise<StoredCards | null> {
  const { prerequisites } = lesson;
  const maxWords = sectionLimit(cards);
  const original = toSections(cards);
  const output = await run("verifyCards", {
    ...lesson,
    cards: original,
    spareWords: Math.max(maxWords - countSectionWords(original), 0),
  });
  if (!(await onProgress())) {
    return null;
  }

  const first = applyFindings(original, listFindings(output), {
    prerequisites,
    maxWords,
  });
  for (const { card, kind, problem } of first.optional) {
    console.info(`Optional finding (${kind}) in section ${card}: ${problem}`);
  }
  let { sections, unresolved } = first;
  const applied = [...first.applied];

  if (unresolved.length > 0) {
    const rewritten = await rewrite(
      lesson,
      sections,
      unresolved,
      maxWords,
      run,
    );
    if (!(await onProgress())) {
      return null;
    }
    if (rewritten) {
      sections = rewritten;
      applied.push(...unresolved.map(({ finding }) => finding));
      unresolved = [];
    } else {
      const forced = applyFindings(
        sections,
        unresolved.map(({ finding }) => finding).filter(isFalse),
        { prerequisites, maxWords: null },
      );
      if (forced.unresolved.length > 0) {
        throw new Error(
          `A false statement could not be corrected: ${describe(forced.unresolved)}`,
        );
      }
      sections = forced.sections;
      applied.push(...forced.applied);
      unresolved = unresolved.filter(({ finding }) => !isFalse(finding));
      if (unresolved.length > 0) {
        console.warn(`Skipped corrections: ${describe(unresolved)}`);
      }
    }
  }
  return withCorrections(cards, sections, applied);
}

const isFalse = ({ kind }: Finding) => kind === "false";

const describe = (skipped: SkippedFinding[]) =>
  skipped
    .map(
      ({ finding: { card, problem }, reason }) =>
        `section ${card} (${reason}): ${problem}`,
    )
    .join("; ");

async function rewrite(
  { concept, prerequisites, objective }: Lesson,
  cards: Section[],
  unresolved: SkippedFinding[],
  maxWords: number,
  run: Run,
): Promise<Section[] | null> {
  try {
    const { sections } = await run("rewriteSections", {
      concept,
      prerequisites,
      objective,
      cards,
      problems: unresolved.map(({ finding }) => ({
        card: finding.card,
        subject: finding.subject,
        problem: finding.problem,
        suggestion: finding.edits.map(({ replace }) => replace).join("\n"),
      })),
      // A lesson that is too long already only has to stay as it is.
      maxWords: Math.max(maxWords, countSectionWords(cards)),
    });
    return cards.map((card, i) => ({
      ...card,
      body: sections.find((section) => section.card === i)?.body ?? card.body,
    }));
  } catch (error) {
    if (error instanceof LlmOutputError) {
      console.warn(`Could not rewrite the sections: ${error.message}`);
      return null;
    }
    throw error;
  }
}
