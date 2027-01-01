import { afterAll, beforeAll } from "bun:test";
import { Glob } from "bun";
import postgres from "postgres";
import { connect, type Db } from "@/db/client";

// Each test file uses its own temporary database on this server. The tests never
// read DATABASE_URL, because Bun loads it from .env and it can be a real one.
export const server = process.env.TEST_DATABASE_URL;

const MIGRATIONS = `${import.meta.dir}/../supabase/migrations`;

/**
 * Creates a migrated database and sets fixture mode for the tests of the current
 * `describe`. Call the result inside a test to get the connection.
 */
export function useTestDb(): () => Db {
  const name = `learnography_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const originalMode = process.env.LLM_MODE;
  let admin: postgres.Sql;
  let db: Db;

  beforeAll(async () => {
    process.env.LLM_MODE = "fixture";
    admin = postgres(server!, { max: 1 });
    await admin.unsafe(`create database ${name}`);
    const url = new URL(server!);
    url.pathname = `/${name}`;
    db = connect(url.href);
    for (const file of [...new Glob("*.sql").scanSync(MIGRATIONS)].sort()) {
      await db.$client.file(`${MIGRATIONS}/${file}`);
    }
  });

  afterAll(async () => {
    if (originalMode === undefined) {
      delete process.env.LLM_MODE;
    } else {
      process.env.LLM_MODE = originalMode;
    }
    await db.$client.end();
    await admin.unsafe(`drop database ${name}`);
    await admin.end();
  });

  return () => db;
}
