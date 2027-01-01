DROP TABLE "xp_events" CASCADE;--> statement-breakpoint
DROP TYPE "public"."xp_reason";--> statement-breakpoint
-- The previous app still reads and writes xp_events. Keep a no-op view until
-- that version is gone, so those queries do not fail. The new app ignores it.
CREATE VIEW "xp_events" AS
SELECT
	NULL::uuid AS "id",
	NULL::uuid AS "learner_id",
	NULL::text AS "reason",
	NULL::smallint AS "amount",
	NULL::uuid AS "source_id",
	NULL::timestamptz AS "created_at"
WHERE false;--> statement-breakpoint
CREATE FUNCTION "xp_events_discard_insert"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "xp_events_discard_insert"
INSTEAD OF INSERT ON "xp_events"
FOR EACH ROW
EXECUTE FUNCTION "xp_events_discard_insert"();
