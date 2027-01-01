// Checks grading and lesson generation with live models: bun run lessons:check
//
// It grades three answers to one proof exercise and generates one middle-school
// and one graduate lesson. Each lesson is saved as Markdown for you to read, and
// every response as JSON. That also happens when the lesson fails.
// The only database write is the usual llm_calls row for each call.
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { insertLlmCall } from "../src/db/queries/llm-calls";
import type { Level } from "../src/domain/constants";
import type { StoredCards } from "../src/domain/lesson";
import { type LlmResponse, runTask } from "../src/llm/run";
import { gradeAnswer } from "../src/server/exercises";
import { writeLessonCards, writeLessonExercises } from "../src/server/lessons";
import {
  type CheckedLesson,
  countLessonWords,
  toMarkdown,
} from "./lesson-report";
import { PROOF_CASES, PROOF_EXERCISE } from "./proof-cases";

const OUTPUT_DIR = resolve(import.meta.dir, "../.cache/lessons-check");

const CONCEPTS: {
  title: string;
  summary: string;
  level: Level;
  prerequisites: string[];
}[] = [
  {
    title: "Absolute Value",
    summary: "The distance of a number from zero on the number line.",
    level: "middle",
    // The app never expands a middle-school concept.
    prerequisites: [],
  },
  {
    title: "Hilbert Space",
    summary:
      "A real or complex inner product space that is complete in the norm given by its inner product.",
    level: "grad",
    prerequisites: [
      "Inner Product",
      "Normed Vector Space",
      "Complete Metric Space",
    ],
  },
];

process.env.LLM_MODE = "live";

let calls = 0;
/** What `run` saw since the current check started. */
let responses: LlmResponse[] = [];
let outputs: CheckedLesson["outputs"] = [];
const run: typeof runTask = async (task, input, options) => {
  const output = await runTask(task, input, {
    ...options,
    onResponse: (response) => responses.push(response),
    logCall: async (record) => {
      calls += 1;
      const seconds = Math.round(record.durationMs / 1000);
      console.log(
        `  call ${calls}: ${task}, ${record.model}, ${seconds} s, ${record.outputTokens ?? "?"} output tokens${record.error ? `, rejected: ${record.error}` : ""}`,
      );
      await insertLlmCall(record);
    },
  });
  outputs.push({ task, input, output } as CheckedLesson["outputs"][number]);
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

await mkdir(OUTPUT_DIR, { recursive: true });
for (const { prerequisites, ...concept } of CONCEPTS) {
  await check(`Lesson: ${concept.title} (${concept.level})`, async () => {
    responses = [];
    outputs = [];
    let objectives: string[] = [];
    let draft: StoredCards | null = null;
    let lesson: CheckedLesson["lesson"] = null;
    let error: string | null = null;
    try {
      ({ objectives } = await run("planLessons", {
        concept,
        prerequisites,
        background: "",
      }));
      const input = {
        concept,
        prerequisites,
        objective: objectives[0],
        earlierObjectives: [],
        nextObjective: objectives[1] ?? null,
        background: "",
        gap: null,
      };
      draft = await writeLessonCards(input, run);
      lesson = await writeLessonExercises(input, draft, run);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    const name = concept.title.toLowerCase().replaceAll(" ", "-");
    const file = `${OUTPUT_DIR}/${name}.md`;
    await Bun.write(
      file,
      toMarkdown({
        title: concept.title,
        prerequisites,
        objectives,
        draft,
        lesson,
        error,
        outputs,
        responses,
      }),
    );
    await Bun.write(
      `${OUTPUT_DIR}/${name}.json`,
      JSON.stringify({ error, draft, lesson, responses, outputs }, null, 2),
    );
    console.log(`  saved to ${file} and ${name}.json`);
    if (!draft || !lesson) {
      return [error ?? "the generation stopped early"];
    }
    const { cards, exercises } = lesson;
    const quick = exercises.filter((e) => e.afterCard !== null).length;
    console.log(
      `  ${objectives.length} lessons planned, ${cards.cards.length} cards, ${quick} quick checks, ${cards.corrections.length} corrections`,
    );
    console.log(
      `  ${countLessonWords(draft)} words in the draft, ${countLessonWords(cards)} after the corrections`,
    );
    return [];
  });
}

console.log(`${calls} model calls in total.`);
// The database connection would otherwise keep the process open.
process.exit(failed ? 1 : 0);
