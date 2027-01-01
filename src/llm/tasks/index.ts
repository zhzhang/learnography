import type { z } from "zod";
import { checkRole } from "./check-role";
import { compareVariant } from "./compare-variant";
import { diagnoseGap } from "./diagnose-gap";
import { expandGraph } from "./expand-graph";
import { gradeAnswer, regradeAnswer } from "./grade-answer";
import { planLessons } from "./plan-lessons";
import { resolveSeed } from "./resolve-seed";
import { reteach } from "./reteach";
import { rewriteSections } from "./rewrite-sections";
import { solveExercises } from "./solve-exercises";
import { tutorLesson } from "./tutor-lesson";
import { verifyCards } from "./verify-cards";
import { writeCards } from "./write-cards";
import { writeExercises } from "./write-exercises";

export const tasks = {
  resolveSeed,
  expandGraph,
  planLessons,
  writeCards,
  writeExercises,
  verifyCards,
  rewriteSections,
  solveExercises,
  compareVariant,
  gradeAnswer,
  regradeAnswer,
  diagnoseGap,
  reteach,
  tutorLesson,
  checkTeacher: checkRole("teacher"),
  checkGrader: checkRole("grader"),
  checkVerifier: checkRole("verifier"),
  checkFast: checkRole("fast"),
};

export type TaskName = keyof typeof tasks;
export type TaskInput<N extends TaskName> = z.infer<(typeof tasks)[N]["input"]>;
export type TaskOutput<N extends TaskName> = z.infer<
  (typeof tasks)[N]["output"]
>;
