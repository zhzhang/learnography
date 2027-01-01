import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  EXERCISE_KINDS,
  LEARNER_CONCEPT_STATES,
  LEVELS,
} from "../domain/constants";
import type { AttemptFeedback } from "../domain/grading";
import type { StoredCards } from "../domain/lesson";
import type { StoredFsrsCard } from "../domain/review";
import type { StoredDiagnosis } from "../domain/stuck";
import type { AnswerKey, RubricItem } from "../llm/tasks/shared";

// Every table has RLS enabled and no policies. That closes Supabase's public
// Data API. The server connects as the table owner, which bypasses RLS.

export const levelEnum = pgEnum("level", LEVELS);
export const learnerConceptState = pgEnum(
  "learner_concept_state",
  LEARNER_CONCEPT_STATES,
);
export const goalStatus = pgEnum("goal_status", [
  "active",
  "completed",
  "abandoned",
]);
export const lessonKind = pgEnum("lesson_kind", ["core", "detour"]);
export const lessonStatus = pgEnum("lesson_status", [
  "planned",
  "generating",
  "cards_ready",
  "ready",
  "failed",
]);
export const exerciseKind = pgEnum("exercise_kind", EXERCISE_KINDS);
export const exerciseSource = pgEnum("exercise_source", [
  "quick_check",
  "core",
  "added",
  "variant",
]);
export const sessionKind = pgEnum("session_kind", ["lesson", "review"]);
export const detourStatus = pgEnum("detour_status", [
  "active",
  "passed",
  "already_known",
]);
export const xpReason = pgEnum("xp_reason", [
  "lesson_completed",
  "correct_answer",
  "serious_attempt",
  "detour_completed",
]);
export const streakDayKind = pgEnum("streak_day_kind", ["active", "freeze"]);

const id = () => uuid("id").primaryKey().defaultRandom();
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => timestamptz("created_at").notNull().defaultNow();
const learnerId = () =>
  uuid("learner_id")
    .notNull()
    .references(() => learners.id, { onDelete: "cascade" });

export const learners = pgTable("learners", {
  id: id(),
  /** IANA name, used to find the learning day, which ends at 3 a.m. */
  timezone: text("timezone").notNull(),
  /** Completed sessions per day. */
  dailyGoal: smallint("daily_goal").notNull().default(1),
  background: text("background").notNull().default(""),
  createdAt: createdAt(),
}).enableRLS();

export const concepts = pgTable("concepts", {
  id: id(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  aliases: text("aliases")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  summary: text("summary").notNull(),
  level: levelEnum("level").notNull(),
  domain: text("domain").notNull(),
  /** Foundational concepts never expand further upstream. */
  foundational: boolean("foundational").notNull().default(false),
  /** When prerequisites were generated. Null until then. */
  expandedAt: timestamptz("expanded_at"),
  createdAt: createdAt(),
}).enableRLS();

/** "Field -> Hilbert Space" has Field as the prerequisite. */
export const conceptEdges = pgTable(
  "concept_edges",
  {
    prerequisiteId: uuid("prerequisite_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.prerequisiteId, t.conceptId] }),
    index("concept_edges_concept_id_idx").on(t.conceptId),
    check("concept_edges_no_self_edge", sql`${t.prerequisiteId} <> ${t.conceptId}`),
  ],
).enableRLS();

export const learnerConcepts = pgTable(
  "learner_concepts",
  {
    learnerId: learnerId(),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    state: learnerConceptState("state").notNull().default("unknown"),
    /** The ts-fsrs card. Null until the concept is mastered. */
    fsrsCard: jsonb("fsrs_card").$type<StoredFsrsCard>(),
    /** A copy of the card's date, for sorting. */
    dueAt: timestamptz("due_at"),
  },
  (t) => [
    primaryKey({ columns: [t.learnerId, t.conceptId] }),
    index("learner_concepts_concept_id_idx").on(t.conceptId),
    index("learner_concepts_due_idx").on(t.learnerId, t.dueAt),
  ],
).enableRLS();

export const goals = pgTable(
  "goals",
  {
    id: id(),
    learnerId: learnerId(),
    seedText: text("seed_text").notNull(),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    status: goalStatus("status").notNull().default("active"),
    createdAt: createdAt(),
  },
  (t) => [
    index("goals_learner_id_idx").on(t.learnerId),
    index("goals_concept_id_idx").on(t.conceptId),
  ],
).enableRLS();

export const lessons = pgTable(
  "lessons",
  {
    id: id(),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    kind: lessonKind("kind").notNull().default("core"),
    /** Order in the concept's plan, from 0. Null for a detour lesson. */
    position: smallint("position"),
    objective: text("objective").notNull(),
    cards: jsonb("cards").$type<StoredCards>(),
    status: lessonStatus("status").notNull().default("planned"),
    generationStartedAt: timestamptz("generation_started_at"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("lessons_concept_id_position_key").on(t.conceptId, t.position),
    check(
      "lessons_position_matches_kind",
      sql`(${t.kind} = 'core') = (${t.position} is not null)`,
    ),
  ],
).enableRLS();

export const exercises = pgTable(
  "exercises",
  {
    id: id(),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    lessonId: uuid("lesson_id").references(() => lessons.id, {
      onDelete: "cascade",
    }),
    /** For a variant, the failed exercise that it replaces. */
    variantOfId: uuid("variant_of_id"),
    kind: exerciseKind("kind").notNull(),
    source: exerciseSource("source").notNull(),
    /** For a quick check, the 0-based card that it follows. */
    afterCard: smallint("after_card"),
    prompt: text("prompt").notNull(),
    /** Only for multiple choice. */
    options: text("options").array(),
    /** 1 (easiest) to 5 (hardest). */
    difficulty: smallint("difficulty").notNull(),
    hints: text("hints")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Private: never send to the browser before the exercise is graded. */
    answerKey: jsonb("answer_key").$type<AnswerKey>().notNull(),
    /** Private: never send to the browser before the exercise is graded. */
    rubric: jsonb("rubric").$type<RubricItem[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.variantOfId],
      foreignColumns: [t.id],
      name: "exercises_variant_of_id_fk",
    }).onDelete("cascade"),
    // Two jobs must not write two variants of one exercise.
    unique("exercises_variant_of_id_key").on(t.variantOfId),
    check(
      "exercises_variant_matches_source",
      sql`(${t.source} = 'variant') = (${t.variantOfId} is not null)`,
    ),
    index("exercises_concept_id_idx").on(t.conceptId),
    index("exercises_lesson_id_idx").on(t.lessonId),
    check("exercises_difficulty_range", sql`${t.difficulty} between 1 and 5`),
  ],
).enableRLS();

export const attempts = pgTable(
  "attempts",
  {
    id: id(),
    learnerId: learnerId(),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    /** What the learner submitted: Typst, a number or an option index. */
    answerSource: text("answer_source").notNull(),
    /**
     * 0 to 1, computed by code. Null when the learner asked for help instead of
     * submitting. The answer is then the unfinished draft.
     */
    score: real("score"),
    feedback: jsonb("feedback").$type<AttemptFeedback>(),
    diagnosis: jsonb("diagnosis").$type<StoredDiagnosis>(),
    hintsUsed: smallint("hints_used").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("attempts_learner_id_created_at_idx").on(t.learnerId, t.createdAt),
    index("attempts_exercise_id_idx").on(t.exerciseId),
    check("attempts_score_range", sql`${t.score} between 0 and 1`),
  ],
).enableRLS();

export const learningSessions = pgTable(
  "learning_sessions",
  {
    id: id(),
    learnerId: learnerId(),
    kind: sessionKind("kind").notNull(),
    lessonId: uuid("lesson_id").references(() => lessons.id, {
      onDelete: "cascade",
    }),
    currentStep: smallint("current_step").notNull().default(0),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    /** The latest saved step or answer. "Continue" opens the latest session. */
    lastActiveAt: timestamptz("last_active_at").notNull().defaultNow(),
    completedAt: timestamptz("completed_at"),
    /** The learning day, which ends at 3 a.m. in the learner's timezone. */
    localDate: date("local_date").notNull(),
  },
  (t) => [
    index("learning_sessions_learner_id_local_date_idx").on(
      t.learnerId,
      t.localDate,
    ),
    index("learning_sessions_lesson_id_idx").on(t.lessonId),
    check(
      "learning_sessions_lesson_matches_kind",
      sql`(${t.kind} = 'lesson') = (${t.lessonId} is not null)`,
    ),
  ],
).enableRLS();

export const detours = pgTable(
  "detours",
  {
    id: id(),
    learnerId: learnerId(),
    /** The failed exercise that opened the detour. */
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    fromConceptId: uuid("from_concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    toConceptId: uuid("to_concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    /** The upstream lesson. Null until it is planned. */
    lessonId: uuid("lesson_id").references(() => lessons.id, {
      onDelete: "set null",
    }),
    /** The detour whose lesson has the failed exercise, if any. */
    parentDetourId: uuid("parent_detour_id"),
    status: detourStatus("status").notNull().default("active"),
    /**
     * When the job that writes the variant last made progress. Null when no job
     * runs. The variant itself is the exercise with this `variant_of_id`.
     */
    variantStartedAt: timestamptz("variant_started_at"),
    createdAt: createdAt(),
    completedAt: timestamptz("completed_at"),
  },
  (t) => [
    foreignKey({
      columns: [t.parentDetourId],
      foreignColumns: [t.id],
      name: "detours_parent_detour_id_fk",
    }).onDelete("cascade"),
    // A double submit or a second tab must not open the same detour twice.
    uniqueIndex("detours_one_active_per_exercise")
      .on(t.learnerId, t.exerciseId)
      .where(sql`${t.status} = 'active'`),
    index("detours_learner_id_idx").on(t.learnerId),
    index("detours_exercise_id_idx").on(t.exerciseId),
    index("detours_from_concept_id_idx").on(t.fromConceptId),
    index("detours_to_concept_id_idx").on(t.toConceptId),
    index("detours_lesson_id_idx").on(t.lessonId),
    index("detours_parent_detour_id_idx").on(t.parentDetourId),
  ],
).enableRLS();

/** Append-only. Totals are computed from these rows. */
export const xpEvents = pgTable(
  "xp_events",
  {
    id: id(),
    learnerId: learnerId(),
    reason: xpReason("reason").notNull(),
    amount: smallint("amount").notNull(),
    /**
     * What earned the XP: the lesson, the detour, the exercise of a correct
     * answer, or the attempt of a serious one.
     */
    sourceId: uuid("source_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // A repeated request must not award the same XP twice.
    uniqueIndex("xp_events_once_per_source").on(
      t.learnerId,
      t.reason,
      t.sourceId,
    ),
  ],
).enableRLS();

/** Append-only. Streaks and freezes are computed from these rows. */
export const streakDays = pgTable(
  "streak_days",
  {
    learnerId: learnerId(),
    localDate: date("local_date").notNull(),
    kind: streakDayKind("kind").notNull(),
  },
  (t) => [primaryKey({ columns: [t.learnerId, t.localDate] })],
).enableRLS();

export const llmCalls = pgTable(
  "llm_calls",
  {
    id: id(),
    task: text("task").notNull(),
    /** As written in `.env`, for example "anthropic:claude-opus-5-6". */
    model: text("model").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    durationMs: integer("duration_ms").notNull(),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("llm_calls_created_at_idx").on(t.createdAt)],
).enableRLS();
