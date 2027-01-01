ALTER TABLE "learning_sessions" ADD COLUMN "last_active_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- The best guess for the sessions that exist already.
UPDATE "learning_sessions" SET "last_active_at" = coalesce("completed_at", "started_at");
