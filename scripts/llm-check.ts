// Makes one small structured call per model role: bun run llm:check
import { modelVariable, type Role, ROLES } from "../src/llm/registry";
import { runTask } from "../src/llm/run";
import type { TaskName } from "../src/llm/tasks";

const CHECKS = {
  teacher: "checkTeacher",
  grader: "checkGrader",
  verifier: "checkVerifier",
  fast: "checkFast",
} satisfies Record<Role, TaskName>;

process.env.LLM_MODE = "live";

let failed = false;
for (const role of ROLES) {
  const label = `${role} (${process.env[modelVariable(role)] || `${modelVariable(role)} is not set`})`;
  try {
    await runTask(CHECKS[role], {});
    console.log(`PASS ${label}`);
  } catch (error) {
    failed = true;
    console.error(
      `FAIL ${label}: ${error instanceof Error ? error.message : error}`,
    );
  }
}

const provider = (role: Role) =>
  process.env[modelVariable(role)]?.split(":")[0];
if (provider("teacher") && provider("teacher") === provider("verifier")) {
  console.warn(
    "WARN MODEL_TEACHER and MODEL_VERIFIER use the same provider. A different one catches more errors.",
  );
}

// The database connection would otherwise keep the process open.
process.exit(failed ? 1 : 0);
