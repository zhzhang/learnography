import { normalizeName } from "../../domain/graph";
import type { TaskInput, TaskName } from "../tasks";
import checkRole from "./check-role.json";
import diagnoseGap from "./diagnose-gap.json";
import expandGraph from "./expand-graph.json";
import {
  approve,
  findCards,
  findExercises,
  findPlan,
  lessonConcepts,
  mark,
  solve,
  tutorFixture,
} from "./lessons";
import {
  proposeRefactorFixture,
  rewriteConceptsFixture,
  rewriteLessonFixture,
} from "./propose-refactor";
import resolveSeed from "./resolve-seed.json";
import reteach from "./reteach.json";

export class MissingFixtureError extends Error {
  constructor(task: TaskName, name: string, saved: string[]) {
    super(
      `Fixture mode has no ${task} output for "${name}". Saved: ${saved.join(", ")}.`,
    );
    this.name = "MissingFixtureError";
  }
}

type Case = { for: string[]; output: unknown };

/** Returns the output saved for a name. Each case lists the names it covers. */
function select(task: TaskName, cases: Case[], name: string): unknown {
  const key = normalizeName(name);
  const match = cases.find((item) =>
    item.for.some((other) => normalizeName(other) === key),
  );
  if (!match) {
    throw new MissingFixtureError(
      task,
      name,
      cases.map((item) => item.for[0]),
    );
  }
  return match.output;
}

/**
 * Picks a saved diagnosis by words in the latest answer and the note, so each
 * outcome can be reached by hand. A real model reads the whole history.
 */
function diagnose(input: TaskInput<"diagnoseGap">): unknown {
  const { concept, attempts, note, upstreamOnly } = input;
  const text = `${attempts.at(-1)?.answer ?? ""}\n${note ?? ""}`;
  const fitting = diagnoseGap.filter(
    ({ when, output }) =>
      new RegExp(when, "i").test(text) &&
      (!upstreamOnly || output.cause === "prerequisite"),
  );
  return select("diagnoseGap", fitting, concept.title);
}

function orMissing(task: TaskName, name: string, output: unknown): unknown {
  if (output === undefined) {
    throw new MissingFixtureError(task, name, lessonConcepts);
  }
  return output;
}

/**
 * Saved outputs for `LLM_MODE=fixture`. The graph tasks have one per concept.
 * The lesson tasks share `lessons.json`, which has whole lessons.
 */
export const fixtures: {
  [N in TaskName]: (input: TaskInput<N>) => unknown;
} = {
  resolveSeed: ({ seed }) => select("resolveSeed", resolveSeed, seed),
  expandGraph: ({ concept }) =>
    select("expandGraph", expandGraph, concept.title),
  planLessons: ({ concept: { title } }) =>
    orMissing("planLessons", title, findPlan(title)),
  writeCards: ({ concept, objective }) => {
    const cards = findCards(objective);
    return orMissing("writeCards", concept.title, cards);
  },
  writeExercises: (input) =>
    orMissing("writeExercises", input.concept.title, findExercises(input)),
  verifyCards: approve,
  rewriteSections: ({ cards, problems }) => ({
    sections: [...new Set(problems.map(({ card }) => card))].map((card) => ({
      card,
      body: cards[card].body,
    })),
  }),
  solveExercises: solve,
  // Saved variants only change the objects. The live check judges a real one.
  compareVariant: () => ({
    sameIdea: true,
    sameSteps: true,
    sameLength: true,
    newConcepts: [],
    problem: null,
  }),
  gradeAnswer: (input) =>
    orMissing("gradeAnswer", input.exercise.key, mark(input, false)),
  regradeAnswer: (input) =>
    orMissing("regradeAnswer", input.exercise.key, mark(input, true)),
  diagnoseGap: diagnose,
  reteach: ({ concept }) => select("reteach", reteach, concept.title),
  tutorLesson: tutorFixture,
  proposeRefactor: proposeRefactorFixture,
  rewriteConcepts: rewriteConceptsFixture,
  rewriteLesson: (input) => rewriteLessonFixture(input, findCards(input.objective)),
  checkTeacher: () => checkRole,
  checkGrader: () => checkRole,
  checkVerifier: () => checkRole,
  checkFast: () => checkRole,
};
