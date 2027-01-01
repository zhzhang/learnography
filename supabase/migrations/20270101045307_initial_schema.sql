CREATE TYPE "public"."detour_status" AS ENUM('active', 'passed', 'already_known');--> statement-breakpoint
CREATE TYPE "public"."exercise_kind" AS ENUM('multiple_choice', 'numeric', 'formula', 'short_answer', 'proof');--> statement-breakpoint
CREATE TYPE "public"."exercise_source" AS ENUM('quick_check', 'core', 'added', 'variant');--> statement-breakpoint
CREATE TYPE "public"."goal_status" AS ENUM('active', 'completed', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."learner_concept_state" AS ENUM('unknown', 'learning', 'known', 'mastered');--> statement-breakpoint
CREATE TYPE "public"."lesson_kind" AS ENUM('core', 'detour');--> statement-breakpoint
CREATE TYPE "public"."lesson_status" AS ENUM('planned', 'generating', 'cards_ready', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."level" AS ENUM('middle', 'high', 'undergrad', 'grad', 'postgrad');--> statement-breakpoint
CREATE TYPE "public"."session_kind" AS ENUM('lesson', 'review');--> statement-breakpoint
CREATE TYPE "public"."streak_day_kind" AS ENUM('active', 'freeze');--> statement-breakpoint
CREATE TYPE "public"."xp_reason" AS ENUM('lesson_completed', 'correct_answer', 'serious_attempt', 'detour_completed');--> statement-breakpoint
CREATE TABLE "attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"learner_id" uuid NOT NULL,
	"exercise_id" uuid NOT NULL,
	"answer_source" text NOT NULL,
	"score" real,
	"feedback" jsonb,
	"diagnosis" jsonb,
	"hints_used" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attempts_score_range" CHECK ("attempts"."score" between 0 and 1)
);
--> statement-breakpoint
ALTER TABLE "attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "concept_edges" (
	"prerequisite_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "concept_edges_prerequisite_id_concept_id_pk" PRIMARY KEY("prerequisite_id","concept_id"),
	CONSTRAINT "concept_edges_no_self_edge" CHECK ("concept_edges"."prerequisite_id" <> "concept_edges"."concept_id")
);
--> statement-breakpoint
ALTER TABLE "concept_edges" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "concepts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"summary" text NOT NULL,
	"level" "level" NOT NULL,
	"domain" text NOT NULL,
	"foundational" boolean DEFAULT false NOT NULL,
	"expanded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "concepts_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "concepts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "detours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"learner_id" uuid NOT NULL,
	"exercise_id" uuid NOT NULL,
	"from_concept_id" uuid NOT NULL,
	"to_concept_id" uuid NOT NULL,
	"lesson_id" uuid,
	"parent_detour_id" uuid,
	"status" "detour_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "detours" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "exercises" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"concept_id" uuid NOT NULL,
	"lesson_id" uuid,
	"kind" "exercise_kind" NOT NULL,
	"source" "exercise_source" NOT NULL,
	"after_card" smallint,
	"prompt" text NOT NULL,
	"options" text[],
	"difficulty" smallint NOT NULL,
	"hints" text[] DEFAULT '{}'::text[] NOT NULL,
	"answer_key" jsonb NOT NULL,
	"rubric" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exercises_difficulty_range" CHECK ("exercises"."difficulty" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "exercises" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"learner_id" uuid NOT NULL,
	"seed_text" text NOT NULL,
	"concept_id" uuid NOT NULL,
	"status" "goal_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "goals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "learner_concepts" (
	"learner_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"state" "learner_concept_state" DEFAULT 'unknown' NOT NULL,
	"fsrs_card" jsonb,
	"due_at" timestamp with time zone,
	CONSTRAINT "learner_concepts_learner_id_concept_id_pk" PRIMARY KEY("learner_id","concept_id")
);
--> statement-breakpoint
ALTER TABLE "learner_concepts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "learners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"timezone" text NOT NULL,
	"daily_goal" smallint DEFAULT 1 NOT NULL,
	"background" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "learners" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "learning_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"learner_id" uuid NOT NULL,
	"kind" "session_kind" NOT NULL,
	"lesson_id" uuid,
	"current_step" smallint DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"local_date" date NOT NULL,
	CONSTRAINT "learning_sessions_lesson_matches_kind" CHECK (("learning_sessions"."kind" = 'lesson') = ("learning_sessions"."lesson_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "learning_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "lessons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"concept_id" uuid NOT NULL,
	"kind" "lesson_kind" DEFAULT 'core' NOT NULL,
	"position" smallint,
	"objective" text NOT NULL,
	"cards" jsonb,
	"status" "lesson_status" DEFAULT 'planned' NOT NULL,
	"generation_started_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lessons_concept_id_position_key" UNIQUE("concept_id","position"),
	CONSTRAINT "lessons_position_matches_kind" CHECK (("lessons"."kind" = 'core') = ("lessons"."position" is not null))
);
--> statement-breakpoint
ALTER TABLE "lessons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "llm_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"duration_ms" integer NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "llm_calls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "streak_days" (
	"learner_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"kind" "streak_day_kind" NOT NULL,
	CONSTRAINT "streak_days_learner_id_local_date_pk" PRIMARY KEY("learner_id","local_date")
);
--> statement-breakpoint
ALTER TABLE "streak_days" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "xp_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"learner_id" uuid NOT NULL,
	"reason" "xp_reason" NOT NULL,
	"amount" smallint NOT NULL,
	"source_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "xp_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_learner_id_learners_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."learners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_exercise_id_exercises_id_fk" FOREIGN KEY ("exercise_id") REFERENCES "public"."exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_edges" ADD CONSTRAINT "concept_edges_prerequisite_id_concepts_id_fk" FOREIGN KEY ("prerequisite_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_edges" ADD CONSTRAINT "concept_edges_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detours" ADD CONSTRAINT "detours_learner_id_learners_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."learners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detours" ADD CONSTRAINT "detours_exercise_id_exercises_id_fk" FOREIGN KEY ("exercise_id") REFERENCES "public"."exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detours" ADD CONSTRAINT "detours_from_concept_id_concepts_id_fk" FOREIGN KEY ("from_concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detours" ADD CONSTRAINT "detours_to_concept_id_concepts_id_fk" FOREIGN KEY ("to_concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detours" ADD CONSTRAINT "detours_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detours" ADD CONSTRAINT "detours_parent_detour_id_fk" FOREIGN KEY ("parent_detour_id") REFERENCES "public"."detours"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_learner_id_learners_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."learners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_concepts" ADD CONSTRAINT "learner_concepts_learner_id_learners_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."learners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_concepts" ADD CONSTRAINT "learner_concepts_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_learner_id_learners_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."learners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "streak_days" ADD CONSTRAINT "streak_days_learner_id_learners_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."learners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xp_events" ADD CONSTRAINT "xp_events_learner_id_learners_id_fk" FOREIGN KEY ("learner_id") REFERENCES "public"."learners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempts_learner_id_created_at_idx" ON "attempts" USING btree ("learner_id","created_at");--> statement-breakpoint
CREATE INDEX "attempts_exercise_id_idx" ON "attempts" USING btree ("exercise_id");--> statement-breakpoint
CREATE INDEX "concept_edges_concept_id_idx" ON "concept_edges" USING btree ("concept_id");--> statement-breakpoint
CREATE INDEX "detours_learner_id_idx" ON "detours" USING btree ("learner_id");--> statement-breakpoint
CREATE INDEX "detours_exercise_id_idx" ON "detours" USING btree ("exercise_id");--> statement-breakpoint
CREATE INDEX "detours_from_concept_id_idx" ON "detours" USING btree ("from_concept_id");--> statement-breakpoint
CREATE INDEX "detours_to_concept_id_idx" ON "detours" USING btree ("to_concept_id");--> statement-breakpoint
CREATE INDEX "detours_lesson_id_idx" ON "detours" USING btree ("lesson_id");--> statement-breakpoint
CREATE INDEX "detours_parent_detour_id_idx" ON "detours" USING btree ("parent_detour_id");--> statement-breakpoint
CREATE INDEX "exercises_concept_id_idx" ON "exercises" USING btree ("concept_id");--> statement-breakpoint
CREATE INDEX "exercises_lesson_id_idx" ON "exercises" USING btree ("lesson_id");--> statement-breakpoint
CREATE INDEX "goals_learner_id_idx" ON "goals" USING btree ("learner_id");--> statement-breakpoint
CREATE INDEX "goals_concept_id_idx" ON "goals" USING btree ("concept_id");--> statement-breakpoint
CREATE INDEX "learner_concepts_concept_id_idx" ON "learner_concepts" USING btree ("concept_id");--> statement-breakpoint
CREATE INDEX "learner_concepts_due_idx" ON "learner_concepts" USING btree ("learner_id","due_at");--> statement-breakpoint
CREATE INDEX "learning_sessions_learner_id_local_date_idx" ON "learning_sessions" USING btree ("learner_id","local_date");--> statement-breakpoint
CREATE INDEX "learning_sessions_lesson_id_idx" ON "learning_sessions" USING btree ("lesson_id");--> statement-breakpoint
CREATE INDEX "llm_calls_created_at_idx" ON "llm_calls" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "xp_events_once_per_source" ON "xp_events" USING btree ("learner_id","reason","source_id");