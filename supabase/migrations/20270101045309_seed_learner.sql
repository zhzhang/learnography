-- The only learner in v1. LEARNER_ID in src/domain/constants.ts is this id.
INSERT INTO "learners" ("id", "timezone")
VALUES ('00000000-0000-4000-8000-000000000001', 'America/Los_Angeles')
ON CONFLICT ("id") DO NOTHING;
