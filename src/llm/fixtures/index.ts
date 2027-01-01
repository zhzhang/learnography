import { normalizeName } from "../../domain/graph";
import type { TaskInput, TaskName } from "../tasks";
import checkRole from "./check-role.json";
import diagnoseGap from "./diagnose-gap.json";
import expandGraph from "./expand-graph.json";
import gradeAnswer from "./grade-answer.json";
import planLessons from "./plan-lessons.json";
import resolveSeed from "./resolve-seed.json";
import verifyLesson from "./verify-lesson.json";
import writeCards from "./write-cards.json";
import writeExercises from "./write-exercises.json";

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
 * Saved outputs for `LLM_MODE=fixture`. The graph tasks have one per concept.
 * The others make one lesson on Hilbert spaces: the grade and the solutions
 * refer to these exercises.
 */
export const fixtures: {
  [N in TaskName]: (input: TaskInput<N>) => unknown;
} = {
  resolveSeed: ({ seed }) => select("resolveSeed", resolveSeed, seed),
  expandGraph: ({ concept }) =>
    select("expandGraph", expandGraph, concept.title),
  planLessons: () => planLessons,
  writeCards: () => writeCards,
  writeExercises: () => writeExercises,
  verifyLesson: () => verifyLesson,
  gradeAnswer: () => gradeAnswer,
  diagnoseGap: () => diagnoseGap,
  checkTeacher: () => checkRole,
  checkGrader: () => checkRole,
  checkVerifier: () => checkRole,
  checkFast: () => checkRole,
};
