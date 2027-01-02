import { expect, spyOn, test } from "bun:test";
import { explainError } from "@/server/action-result";

test("a timed-out model call is shown as a retryable error", () => {
  const logged = spyOn(console, "error").mockImplementation(() => {});
  const timeout = new Error("The operation timed out.");
  timeout.name = "TimeoutError";
  expect(explainError("apply a concept rewrite", timeout)).toBe(
    "The model did not answer in time. Try again.",
  );
  logged.mockRestore();
});
