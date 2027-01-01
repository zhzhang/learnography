export const LEVELS = [
  "middle",
  "high",
  "undergrad",
  "grad",
  "postgrad",
] as const;
export type Level = (typeof LEVELS)[number];

export const EXERCISE_KINDS = [
  "multiple_choice",
  "numeric",
  "formula",
  "short_answer",
  "proof",
] as const;
export type ExerciseKind = (typeof EXERCISE_KINDS)[number];

export const LEARNER_CONCEPT_STATES = [
  "unknown",
  "learning",
  "known",
  "mastered",
] as const;
export type LearnerConceptState = (typeof LEARNER_CONCEPT_STATES)[number];

/** The only learner in v1. The seed migration inserts this row. */
export const LEARNER_ID = "00000000-0000-4000-8000-000000000001";
