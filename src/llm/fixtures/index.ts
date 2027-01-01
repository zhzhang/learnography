import type { TaskName } from "../tasks";
import checkRole from "./check-role.json";
import diagnoseGap from "./diagnose-gap.json";
import expandGraph from "./expand-graph.json";
import gradeAnswer from "./grade-answer.json";
import planLessons from "./plan-lessons.json";
import resolveSeed from "./resolve-seed.json";
import verifyLesson from "./verify-lesson.json";
import writeCards from "./write-cards.json";
import writeExercises from "./write-exercises.json";

/**
 * Saved outputs for `LLM_MODE=fixture`. Together they make one lesson on
 * Hilbert spaces: the grade and the solutions refer to these exercises.
 */
export const fixtures: Record<TaskName, unknown> = {
  resolveSeed,
  expandGraph,
  planLessons,
  writeCards,
  writeExercises,
  verifyLesson,
  gradeAnswer,
  diagnoseGap,
  checkTeacher: checkRole,
  checkGrader: checkRole,
  checkVerifier: checkRole,
  checkFast: checkRole,
};
