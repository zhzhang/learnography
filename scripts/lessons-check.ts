// Checks grading and lesson generation with live models: bun run lessons:check
//
// It grades three answers to one proof exercise and generates one middle-school
// and one graduate lesson. The lessons are saved as Markdown for you to read.
// The only database write is the usual llm_calls row for each call.
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { insertLlmCall } from "../src/db/queries/llm-calls";
import type { Level } from "../src/domain/constants";
import type { StoredCards } from "../src/domain/lesson";
import { runTask } from "../src/llm/run";
import type { TaskOutput } from "../src/llm/tasks";
import { countWords } from "../src/llm/tasks/shared";
import { findGaps } from "../src/llm/tasks/verify-lesson";
import type { Exercise } from "../src/llm/tasks/write-exercises";
import { gradeAnswer } from "../src/server/exercises";
import { writeLessonCards, writeLessonExercises } from "../src/server/lessons";
import { PROOF_CASES, PROOF_EXERCISE } from "./proof-cases";

const OUTPUT_DIR = resolve(import.meta.dir, "../.cache/lessons-check");

const CONCEPTS: { title: string; summary: string; level: Level }[] = [
  {
    title: "Absolute Value",
    summary: "The distance of a number from zero on the number line.",
    level: "middle",
  },
  {
    title: "Hilbert Space",
    summary:
      "A real or complex inner product space that is complete in the norm given by its inner product.",
    level: "grad",
  },
];

process.env.LLM_MODE = "live";

let calls = 0;
/** Filled by `run`, because the app itself does not keep the checklist. */
let checklists: TaskOutput<"verifyLesson">["checklist"][] = [];
const run: typeof runTask = async (task, input, options) => {
  const output = await runTask(task, input, {
    ...options,
    logCall: async (record) => {
      calls += 1;
      const seconds = Math.round(record.durationMs / 1000);
      console.log(
        `  call ${calls}: ${task}, ${record.model}, ${seconds} s${record.error ? `, rejected: ${record.error}` : ""}`,
      );
      await insertLlmCall(record);
    },
  });
  if (task === "verifyLesson") {
    checklists.push((output as TaskOutput<"verifyLesson">).checklist);
  }
  return output;
};

let failed = false;
/** Runs one check. An error fails it, and the others still run. */
async function check(name: string, body: () => Promise<string[]>) {
  console.log(name);
  let problems: string[];
  try {
    problems = await body();
  } catch (error) {
    problems = [error instanceof Error ? error.message : String(error)];
  }
  failed ||= problems.length > 0;
  for (const problem of problems) {
    console.error(`  ${problem}`);
  }
  console.log(`${problems.length === 0 ? "PASS" : "FAIL"} ${name}\n`);
}

for (const { name, answer, missed, score } of PROOF_CASES) {
  await check(`Grading: ${name}`, async () => {
    const before = calls;
    const grade = await gradeAnswer(
      { ...PROOF_EXERCISE, id: PROOF_EXERCISE.key },
      answer,
      run,
    );
    const { items, feedback, blank } = grade.feedback;
    const lost = items.filter(({ met }) => !met);
    console.log(`  score ${grade.score}, feedback: ${feedback}`);
    for (const { rubricId, evidence } of lost) {
      console.log(`  ${rubricId} not met: ${evidence}`);
    }
    const ids = lost.map(({ rubricId }) => rubricId);
    return [
      ...(grade.score === score ? [] : [`expected a score of ${score}`]),
      ...(ids.join() === missed.join()
        ? []
        : [`expected to lose [${missed}], lost [${ids}]`]),
      ...(blank && calls > before ? ["a blank answer called a model"] : []),
    ];
  });
}

const toMarkdown = (
  title: string,
  objectives: string[],
  cards: StoredCards,
  exercises: Exercise[],
) => `# ${title}

${objectives.map((objective, i) => `${i + 1}. ${objective}`).join("\n")}

${cards.hook}

${cards.cards.map((card) => `## ${card.title}\n\n${card.body}`).join("\n\n")}

## Recap

${cards.recap}

${cards.nextPreview ?? ""}

## Corrections by the verifier

${cards.corrections.map(({ section, problem }) => `- Section ${section}: ${problem}`).join("\n") || "None."}

## Checklist of the verifier

${checklists
  .map(
    ({ terms, claims }, i) => `Round ${i + 1}, before its corrections:

${terms.map((t) => `- ${t.status}${t.failingCase ? `, failing case ${t.failingCase}` : ""}: \`${t.term}\` (section ${t.card}) \`${t.evidence}\``).join("\n")}
${claims.map((c) => `- ${c.status}: \`${c.claim}\` (section ${c.card}) \`${c.evidence}\``).join("\n")}`,
  )
  .join("\n\n")}

${exercises
  .map(
    (e) => `## Exercise ${e.key} (${e.kind}, difficulty ${e.difficulty})

${e.prompt}

${(e.options ?? []).map((option, i) => `${i}. ${option}`).join("\n")}

**Solution.** ${e.answerKey.solution}

${e.rubric.map((r) => `- ${r.id} (${r.points}): ${r.criterion}`).join("\n")}`,
  )
  .join("\n\n")}
`;

await mkdir(OUTPUT_DIR, { recursive: true });
for (const concept of CONCEPTS) {
  await check(`Lesson: ${concept.title} (${concept.level})`, async () => {
    checklists = [];
    const { objectives } = await run("planLessons", {
      concept,
      prerequisites: [],
      background: "",
    });
    const input = {
      concept,
      objective: objectives[0],
      earlierObjectives: [],
      nextObjective: objectives[1] ?? null,
      background: "",
      gap: null,
    };
    const draft = await writeLessonCards(input, run);
    const lesson = await writeLessonExercises(input, draft, run);
    if (!lesson) {
      return ["the generation stopped early"];
    }
    const { cards, exercises } = lesson;
    const file = `${OUTPUT_DIR}/${concept.title.toLowerCase().replaceAll(" ", "-")}.md`;
    await Bun.write(
      file,
      toMarkdown(concept.title, objectives, cards, exercises),
    );
    const gaps = checklists.flatMap(findGaps);
    const words = countWords(
      [
        cards.hook,
        ...cards.cards.flatMap((c) => [c.title, c.body]),
        cards.recap,
        cards.nextPreview ?? "",
      ].join(" "),
    );
    const checks = exercises.filter((e) => e.afterCard !== null).length;
    console.log(
      `  ${objectives.length} lessons planned, ${cards.cards.length} cards, ${checks} quick checks, ${cards.corrections.length} corrections`,
    );
    console.log(
      `  ${words} words, ${checklists.length} verification rounds, ${gaps.length} gaps found and corrected`,
    );
    console.log(`  saved to ${file}`);
    return [];
  });
}

console.log(`${calls} model calls in total.`);
// The database connection would otherwise keep the process open.
process.exit(failed ? 1 : 0);
