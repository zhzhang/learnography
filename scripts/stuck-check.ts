// Checks the stuck flow with live models: bun run stuck:check
//
// It diagnoses a slip, a gap in the concept and a prerequisite gap. Then it
// writes the detour lesson for the last one, and checks that a recorded variant
// is rejected. That is 9 paid calls, and at most 26 when outputs are rejected.
// With --full it also writes a re-explanation and a variant of the exercise:
// 14 calls, at most 50. The lesson and, with --full, the re-explanation and the
// variant are saved even when the check fails.
// The only database write is the usual llm_calls row for each call.
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { insertLlmCall } from "../src/db/queries/llm-calls";
import type { StoredCards } from "../src/domain/lesson";
import { type LlmResponse, runTask } from "../src/llm/run";
import type { TaskInput, TaskName, TaskOutput } from "../src/llm/tasks";
import type { Exercise } from "../src/llm/tasks/write-exercises";
import { variantMatches } from "../src/llm/tasks/compare-variant";
import { writeLessonCards, writeLessonExercises } from "../src/server/lessons";
import { writeCheckedVariant } from "../src/server/variant";
import saved from "../src/llm/fixtures/lessons.json";
import { recordedComparison } from "./recorded-variant";
import { EXISTING, STUCK_CASES, type StuckCase } from "./stuck-cases";

const OUTPUT_DIR = resolve(import.meta.dir, "../.cache/stuck-check");
const full = process.argv.includes("--full");

process.env.LLM_MODE = "live";

let calls = 0;
/** What `run` saw since the current saved check started. */
let responses: LlmResponse[] = [];
let outputs: {
  [N in TaskName]: { task: N; input: TaskInput<N>; output: TaskOutput<N> };
}[TaskName][] = [];
const run: typeof runTask = async (task, input, options) => {
  const output = await runTask(task, input, {
    ...options,
    onResponse: (response) => responses.push(response),
    logCall: async (record) => {
      calls += 1;
      const seconds = Math.round(record.durationMs / 1000);
      console.log(
        `  call ${calls}: ${task}, ${record.model}, ${seconds} s${record.error ? `, rejected: ${record.error}` : ""}`,
      );
      await insertLlmCall(record);
    },
  });
  outputs.push({ task, input, output } as (typeof outputs)[number]);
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

async function save(name: string, text: string, data: unknown) {
  const file = `${OUTPUT_DIR}/${name}.md`;
  await Bun.write(file, text);
  await Bun.write(
    `${OUTPUT_DIR}/${name}.json`,
    JSON.stringify(data, null, 2),
  );
  console.log(`  saved to ${file} and ${name}.json`);
}

type Diagnosis = TaskOutput<"diagnoseGap">;

const diagnose = ({ concept, exercise, attempts, note }: StuckCase) =>
  run("diagnoseGap", {
    concept,
    exercise: toPrompt(exercise),
    solution: exercise.answerKey.solution,
    attempts,
    note,
    existing: EXISTING,
    downstream: [{ id: "itself", title: concept.title, aliases: [] }],
    detours: [],
    upstreamOnly: false,
  });

const toPrompt = ({ key, kind, prompt, options }: Exercise) => ({
  key,
  kind,
  prompt,
  options,
});

const targetOf = ({ existingConceptId, newConcept }: Diagnosis) => {
  const known = EXISTING.find(({ id }) => id === existingConceptId);
  return (
    newConcept ??
    (known && { ...known, summary: known.title, level: "undergrad" as const })
  );
};

const toMarkdown = (cards: StoredCards, exercises: Exercise[]) => `${cards.hook}

${cards.cards.map((card) => `## ${card.title}\n\n${card.body}`).join("\n\n")}

## Recap

${cards.recap}

## Corrections by the verifier

${cards.corrections.map(({ section, problem }) => `- Section ${section}: ${problem}`).join("\n") || "None."}

${exercises.map(exerciseToMarkdown).join("\n\n")}
`;

const exerciseToMarkdown = (
  e: Exercise,
) => `## Exercise ${e.key} (${e.kind}, difficulty ${e.difficulty})

${e.prompt}

${(e.options ?? []).map((option, i) => `${i}. ${option}`).join("\n")}

**Solution.** ${e.answerKey.solution}

${e.rubric.map((r) => `- ${r.id} (${r.points}): ${r.criterion}`).join("\n")}`;

await mkdir(OUTPUT_DIR, { recursive: true });

const diagnoses = new Map<StuckCase, Diagnosis>();
for (const item of STUCK_CASES) {
  await check(`Diagnosis: ${item.name}`, async () => {
    const diagnosis = await diagnose(item);
    diagnoses.set(item, diagnosis);
    const { cause, gap, evidence } = diagnosis;
    const target = targetOf(diagnosis)?.title;
    console.log(`  cause: ${cause}${target ? `, ${target}` : ""}`);
    console.log(`  gap, which the learner reads: ${gap}`);
    console.log(`  evidence, which the learner does not see: ${evidence}`);
    return [
      ...(cause === item.cause ? [] : [`expected the cause ${item.cause}`]),
      ...(item.target && target && !item.target.test(target)
        ? [`"${target}" does not fit this gap`]
        : []),
      ...(item.secret.test(gap) ? ["the gap gives away the solution"] : []),
    ];
  });
}

const stuck = STUCK_CASES.find(({ cause }) => cause === "prerequisite")!;
await check("Detour lesson for the prerequisite gap", async () => {
  const diagnosis = diagnoses.get(stuck);
  const target = diagnosis && targetOf(diagnosis);
  if (!target) {
    return ["skipped, because the diagnosis named no prerequisite"];
  }
  const { title, summary, level } = target;
  const prerequisites = EXISTING.map(({ title: name }) => name);
  const input = {
    concept: { title, summary, level },
    prerequisites,
    objective: diagnosis.gap,
    earlierObjectives: [],
    nextObjective: null,
    background: "",
    gap: {
      missing: diagnosis.gap,
      exercise: stuck.exercise.prompt,
      answers: stuck.attempts.map(({ answer }) => answer),
      note: stuck.note,
    },
  };
  responses = [];
  outputs = [];
  let draft: StoredCards | null = null;
  let lesson: { cards: StoredCards; exercises: Exercise[] } | null = null;
  let error: string | null = null;
  try {
    draft = await writeLessonCards(input, run);
    lesson = await writeLessonExercises(input, draft, run);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  const cards = lesson?.cards ?? draft;
  await save(
    "detour-lesson",
    `# ${title}\n\nGap: ${diagnosis.gap}\n\n${
      lesson
        ? toMarkdown(lesson.cards, lesson.exercises)
        : cards
          ? toMarkdown(cards, [])
          : "The lesson was not written."
    }${error ? `\n\n## Error\n\n${error}\n` : ""}`,
    { error, draft, lesson, responses, outputs },
  );
  if (!lesson) {
    return [error ?? "the generation stopped early"];
  }
  console.log(
    `  ${title}: ${lesson.cards.cards.length} cards, ${lesson.exercises.length} exercises, ${lesson.cards.corrections.length} corrections`,
  );
  return [];
});

if (full) {
  const unclear = STUCK_CASES.find(({ cause }) => cause === "current_concept")!;
  await check("Re-explanation of the gap in the concept", async () => {
    const diagnosis = diagnoses.get(unclear);
    if (!diagnosis) {
      return ["skipped, because there is no diagnosis"];
    }
    responses = [];
    outputs = [];
    let title = "";
    let body = "";
    let error: string | null = null;
    try {
      ({ title, body } = await run("reteach", {
        concept: unclear.concept,
        gap: diagnosis.gap,
        exercise: toPrompt(unclear.exercise),
        answers: unclear.attempts.map(({ answer }) => answer),
        note: unclear.note,
        earlier: [],
      }));
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    await save(
      "re-explanation",
      `# ${title || "Re-explanation"}\n\n${body || "The explanation was not written."}${error ? `\n\n## Error\n\n${error}\n` : ""}`,
      { error, title, body, responses, outputs },
    );
    return error ? [error] : [];
  });

  await check("Variant of the failed exercise", async () => {
    const { prompt, difficulty } = stuck.exercise;
    const lesson = saved
      .find(({ concepts }) => concepts.includes("Hilbert Space"))!
      .lessons[0];
    responses = [];
    outputs = [];
    let variant: Exercise | null = null;
    let error: string | null = null;
    try {
      variant = await writeCheckedVariant(
        {
          concept: stuck.concept,
          objective: lesson.objective,
          difficulty,
          original: stuck.exercise,
          lesson: {
            objective: lesson.objective,
            cards: lesson.cards as StoredCards,
          },
          prerequisites: EXISTING.map(({ title }) => ({
            title,
            summary: title,
            level: "undergrad" as const,
          })),
          avoid: [prompt],
        },
        run,
      );
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    await save(
      "variant",
      `# Original\n\n${prompt}\n\n${
        variant
          ? exerciseToMarkdown(variant)
          : "The variant was not the same exercise as the original."
      }${error ? `\n\n## Error\n\n${error}\n` : ""}`,
      { error, variant, responses, outputs },
    );
    if (!variant) {
      return [error ?? "the variant was not the same exercise as the original"];
    }
    return [];
  });
}

await check("Recorded variant is rejected", async () => {
  const lesson = saved
    .find(({ concepts }) => concepts.includes("Hilbert Space"))!
    .lessons[0];
  const verdict = await run(
    "compareVariant",
    recordedComparison(
      {
        objective: lesson.objective,
        cards: lesson.cards.cards,
      },
      EXISTING.map(({ title }) => ({
        title,
        summary: title,
        level: "undergrad" as const,
      })),
    ),
  );
  console.log(
    `  same idea: ${verdict.sameIdea}, same steps: ${verdict.sameSteps}, same length: ${verdict.sameLength}`,
  );
  console.log(`  new concepts: ${verdict.newConcepts.join(", ") || "none"}`);
  console.log(`  problem: ${verdict.problem ?? "none"}`);
  return variantMatches(verdict)
    ? ["the recorded variant was accepted"]
    : [];
});

console.log(`${calls} model calls in total.`);
// The database connection would otherwise keep the process open.
process.exit(failed ? 1 : 0);
