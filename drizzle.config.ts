import { defineConfig } from "drizzle-kit";

// Only generates SQL. The Supabase CLI applies it, so there are no credentials.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./supabase/migrations",
  migrations: { prefix: "supabase" },
});
