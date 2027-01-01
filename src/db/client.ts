import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

function createDb() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set. Add it to .env.");
  }
  // Supabase's transaction pooler does not support prepared statements.
  return drizzle(postgres(url, { prepare: false }), { schema });
}

export type Db = ReturnType<typeof createDb>;

// On globalThis, so that a dev-server reload does not leak connections.
const store = globalThis as typeof globalThis & { learnographyDb?: Db };

/** Connects on first use, so a build or a fixture run needs no database. */
export function getDb(): Db {
  return (store.learnographyDb ??= createDb());
}
