// Checks the stuck flow with live models: bun run stuck:check
//
// It diagnoses a slip, a gap in the concept and a prerequisite gap. Then it
// writes the detour lesson for the last one, and checks that a recorded variant
// is rejected. That is 8 paid calls, and at most 22 when outputs are rejected.
// With --full it also writes a re-explanation and a variant of the exercise:
// 13 calls, at most 46.
// The only database write is the usual llm_calls row for each call.
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { insertLlmCall } from "../src/db/queries/llm-calls";
import type { StoredCards } from "../src/domain/lesson";
import { runTask } from "../src/llm/run";
import type { TaskOutput } from "../src/llm/tasks";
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
const run: typeof runTask = (task, input, options) =>
  runTask(task, input, {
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

async function save(name: string, text: string) {
  const file = `${OUTPUT_DIR}/${name}.md`;
  await Bun.write(file, text);
  console.log(`  saved to ${file}`);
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
  const input = {
    concept: { title, summary, level },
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
  const draft = await writeLessonCards(input, run);
  const lesson = await writeLessonExercises(input, draft, run);
  if (!lesson) {
    return ["the generation stopped early"];
  }
  const { cards, exercises } = lesson;
  console.log(
    `  ${title}: ${cards.cards.length} cards, ${exercises.length} exercises, ${cards.corrections.length} corrections`,
  );
  await save(
    "detour-lesson",
    `# ${title}\n\nGap: ${diagnosis.gap}\n\n${toMarkdown(cards, exercises)}`,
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
    const { title, body } = await run("reteach", {
      concept: unclear.concept,
      gap: diagnosis.gap,
      exercise: toPrompt(unclear.exercise),
      answers: unclear.attempts.map(({ answer }) => answer),
      note: unclear.note,
      earlier: [],
    });
    await save("re-explanation", `# ${title}\n\n${body}\n`);
    return [];
  });

  await check("Variant of the failed exercise", async () => {
    const { prompt, difficulty } = stuck.exercise;
    const lesson = saved
      .find(({ concepts }) => concepts.includes("Hilbert Space"))!
      .lessons[0];
    const variant = await writeCheckedVariant(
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
    if (!variant) {
      return ["the variant was not the same exercise as the original"];
    }
    await save(
      "variant",
      `# Original\n\n${prompt}\n\n${exerciseToMarkdown(variant)}\n`,
    );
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
