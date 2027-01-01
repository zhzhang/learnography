import { applyFindings, countSectionWords } from "../src/domain/corrections";
import { type StoredCards, toSections } from "../src/domain/lesson";
import type { LlmResponse } from "../src/llm/run";
import type { TaskInput, TaskName, TaskOutput } from "../src/llm/tasks";
import { countWords } from "../src/llm/tasks/shared";
import type { Finding } from "../src/llm/tasks/verify-cards";
import type { Exercise } from "../src/llm/tasks/write-exercises";
import { listFindings, sectionLimit } from "../src/server/corrected-cards";

/** Everything that one lesson of the live check produced, also if it failed. */
export type CheckedLesson = {
  title: string;
  prerequisites: string[];
  objectives: string[];
  draft: StoredCards | null;
  lesson: { cards: StoredCards; exercises: Exercise[] } | null;
  error: string | null;
  /** Accepted outputs, in the order in which they arrived. */
  outputs: {
    [N in TaskName]: { task: N; input: TaskInput<N>; output: TaskOutput<N> };
  }[TaskName][];
  /** Every response, also the rejected ones. */
  responses: LlmResponse[];
};

export const countLessonWords = (cards: StoredCards): number =>
  countSectionWords(toSections(cards)) + countWords(cards.nextPreview ?? "");

const cardsText = (cards: StoredCards) =>
  [
    ...toSections(cards).map(({ title, body }) => `### ${title}\n\n${body}`),
    cards.nextPreview ?? "",
  ].join("\n\n");

function findingsText(
  draft: StoredCards,
  output: TaskOutput<"verifyCards">,
  prerequisites: string[],
): string {
  const result = applyFindings(toSections(draft), listFindings(output), {
    prerequisites,
    maxWords: sectionLimit(draft),
  });
  const show = (decision: string, finding: Finding) =>
    [
      `### ${decision}: ${finding.kind} in section ${finding.card}`,
      finding.problem,
      `- Subject: \`${finding.subject}\``,
      `- Impact: \`${finding.impact}\`, blocks: ${finding.blocks}`,
      ...finding.edits.map(
        ({ find, replace }) =>
          `\n\`\`\`\`text\nfind:    ${find}\nreplace: ${replace}\n\`\`\`\``,
      ),
    ].join("\n\n");
  const { terms, claims } = output.checklist;
  return [
    ...result.applied.map((f) => show("Applied", f)),
    ...result.unresolved.map(({ finding, reason }) =>
      show(`Required, but the edits did not work (${reason})`, finding),
    ),
    ...result.optional.map((f) => show("Skipped as optional", f)),
    "### Checklist",
    [
      ...terms.map((t) => `- ${t.status}: \`${t.term}\` (section ${t.card})`),
      ...claims.map((c) => `- ${c.status}: \`${c.claim}\` (section ${c.card})`),
    ].join("\n"),
  ].join("\n\n");
}

const exerciseText = (
  e: Exercise,
) => `### ${e.key} (${e.kind}, difficulty ${e.difficulty})

${e.prompt}

${(e.options ?? []).map((option, i) => `${i}. ${option}`).join("\n")}

**Solution.** ${e.answerKey.solution}

${e.rubric.map((r) => `- ${r.id} (${r.points}): ${r.criterion}`).join("\n")}`;

export function toMarkdown(checked: CheckedLesson): string {
  const { title, objectives, draft, lesson, error, outputs, responses } =
    checked;
  const parts = [
    `# ${title}`,
    lesson ? "" : `**This lesson failed.** ${error ?? "It stopped early."}`,
    objectives.map((objective, i) => `${i + 1}. ${objective}`).join("\n"),
  ];
  if (lesson) {
    parts.push("## Lesson", cardsText(lesson.cards));
  }
  if (draft) {
    parts.push("## Draft before the corrections", cardsText(draft));
  }

  for (const item of outputs) {
    if (item.task === "verifyCards" && draft) {
      parts.push(
        "## Findings of the verifier",
        findingsText(draft, item.output, checked.prerequisites),
      );
    }
    if (item.task === "rewriteSections") {
      parts.push(
        "## Rewritten sections",
        ...item.output.sections.map(
          (s) => `### Section ${s.card}\n\n${s.body}`,
        ),
      );
    }
  }

  if (lesson) {
    parts.push("## Exercises", ...lesson.exercises.map(exerciseText));
  }
  const kept = new Set(lesson?.exercises.map(({ prompt }) => prompt));
  const unused = outputs
    .flatMap((o) => (o.task === "writeExercises" ? o.output.exercises : []))
    .filter(({ prompt }) => !kept.has(prompt));
  if (unused.length > 0) {
    parts.push(
      "## Exercises that are not in the lesson",
      ...unused.map(exerciseText),
    );
  }
  const solutions = outputs.flatMap((o) =>
    o.task === "solveExercises" ? o.output.solutions : [],
  );
  if (solutions.length > 0) {
    parts.push(
      "## Independent solutions",
      ...solutions.map(
        (s) =>
          `### ${s.key}\n\n${s.solution}\n\n- Option: ${s.correctOption}, value: ${s.numericValue}\n- Problem: ${s.problem ?? "none"}\n- Weakness: ${s.weakness ?? "none"}`,
      ),
    );
  }

  const rejected = responses.filter(({ issues }) => issues.length > 0);
  if (rejected.length > 0) {
    parts.push(
      "## Rejected responses",
      ...rejected.map(
        ({ task, text, issues }) =>
          `### ${task}\n\n${issues.map((issue) => `- ${issue}`).join("\n")}\n\n\`\`\`\`json\n${text ?? "No text."}\n\`\`\`\``,
      ),
    );
  }
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}
