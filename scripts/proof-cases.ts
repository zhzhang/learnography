import saved from "../src/llm/fixtures/lessons.json";
import type { Exercise } from "../src/llm/tasks/write-exercises";

const hilbert = saved.find(({ concepts }) =>
  concepts.includes("Hilbert Space"),
)!;

/** Prove that a closed subspace of a Hilbert space is a Hilbert space. */
export const PROOF_EXERCISE = hilbert.lessons[0].exercises.find(
  ({ key }) => key === "core",
) as Exercise;

const OPENING = `The inner product of $H$ satisfies its three conditions for all vectors of $H$, so also for the vectors of $M$. So $M$ is an inner product space with the same norm.

Let $(x_n)$ be a Cauchy sequence in $M$. It is also a Cauchy sequence in $H$. Since $H$ is complete, there is an $x in H$ with $x_n -> x$.`;

/** Typst answers with the rubric items that each one must lose. */
export const PROOF_CASES: {
  name: string;
  answer: string;
  missed: string[];
  score: number;
}[] = [
  {
    name: "correct proof",
    answer: `${OPENING}

Since $M$ is closed, $x in M$. So every Cauchy sequence in $M$ converges to an element of $M$, and $M$ is a Hilbert space.`,
    missed: [],
    score: 1,
  },
  {
    name: "proof without the step that the limit lies in M",
    answer: `${OPENING}

So every Cauchy sequence in $M$ converges, and $M$ is a Hilbert space.`,
    missed: ["r3"],
    score: 0.6,
  },
  {
    // It compiles, so the editor does not stop it.
    name: "blank answer",
    answer: "// I do not know how to start.",
    missed: [],
    score: 0,
  },
];
