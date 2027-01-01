ALTER TABLE "detours" ADD COLUMN "variant_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "exercises" ADD COLUMN "variant_of_id" uuid;--> statement-breakpoint
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_variant_of_id_fk" FOREIGN KEY ("variant_of_id") REFERENCES "public"."exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "detours_one_active_per_exercise" ON "detours" USING btree ("learner_id","exercise_id") WHERE "detours"."status" = 'active';--> statement-breakpoint
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_variant_of_id_key" UNIQUE("variant_of_id");--> statement-breakpoint
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_variant_matches_source" CHECK (("exercises"."source" = 'variant') = ("exercises"."variant_of_id" is not null));