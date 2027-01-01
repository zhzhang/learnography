import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";
import { LEARNER_ID } from "@/domain/constants";

const MIGRATIONS = `${import.meta.dir}/../supabase/migrations`;
const files = [...new Glob("*.sql").scanSync(MIGRATIONS)].sort();
const sql = (
  await Promise.all(files.map((file) => Bun.file(`${MIGRATIONS}/${file}`).text()))
).join("\n");

const tables = Object.values(schema).flatMap((value: unknown) =>
  is(value, PgTable) ? [getTableConfig(value)] : [],
);

describe("schema", () => {
  test("enables RLS without policies on every table", () => {
    expect(tables).toHaveLength(13);
    for (const table of tables) {
      expect([table.name, table.enableRLS]).toEqual([table.name, true]);
      expect([table.name, table.policies.length]).toEqual([table.name, 0]);
      expect(sql).toContain(
        `ALTER TABLE "${table.name}" ENABLE ROW LEVEL SECURITY`,
      );
    }
  });

  test("seeds the learner that the app uses", () => {
    expect(sql).toContain(`'${LEARNER_ID}'`);
  });
});

test("migration versions are unique, because Supabase keys on them", () => {
  const versions = files.map((file) => file.split("_")[0]);
  expect(new Set(versions).size).toBe(files.length);
});
