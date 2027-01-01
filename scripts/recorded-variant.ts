import type { TaskInput } from "../src/llm/tasks";
import type { Exercise } from "../src/llm/tasks/write-exercises";
import { PROOF_EXERCISE } from "./proof-cases";

/**
 * A variant from the first live run. The original asks to prove that a closed
 * subspace of a Hilbert space is a Hilbert space. This one asks for the graph
 * inner product of a closed operator, so it must be rejected.
 */
export const RECORDED_VARIANT: Exercise = {
  key: "core",
  kind: "proof",
  prompt:
    "Let $H$ be a Hilbert space with inner product $\\langle \\cdot, \\cdot \\rangle$ and norm $\\lVert \\cdot \\rVert$. Let $D \\subseteq H$ be a linear subspace, not assumed to be closed in $H$, and let $T : D \\to H$ be a linear map with this property:\n\nwhenever $(x_n)$ is a sequence in $D$ such that $x_n \\to x$ and $T x_n \\to y$ in $H$, then $x \\in D$ and $T x = y$.\n\nFor $u, v \\in D$ define\n$$\\langle u, v \\rangle_T = \\langle u, v \\rangle + \\langle T u, T v \\rangle.$$\n\nProve from the definition that $D$ with $\\langle \\cdot, \\cdot \\rangle_T$ is a Hilbert space. Include a brief check that $\\langle \\cdot, \\cdot \\rangle_T$ is an inner product, and justify each step of the completeness argument.",
  options: null,
  afterCard: null,
  difficulty: 3,
  hints: [],
  answerKey: {
    solution:
      "Since $T$ is linear and $\\langle \\cdot, \\cdot \\rangle$ is an inner product, $\\langle u, v \\rangle_T$ is linear in the same argument as $\\langle \\cdot, \\cdot \\rangle$ and is conjugate symmetric. Also $\\langle u, u \\rangle_T = \\lVert u \\rVert^2 + \\lVert T u \\rVert^2 \\ge \\lVert u \\rVert^2 \\ge 0$, so $\\langle u, u \\rangle_T = 0$ forces $u = 0$. Hence it is an inner product on $D$, with norm $\\lVert u \\rVert_T^2 = \\lVert u \\rVert^2 + \\lVert T u \\rVert^2$.\n\nLet $(x_n)$ be a Cauchy sequence in $D$ for $\\lVert \\cdot \\rVert_T$. By linearity of $T$, $\\lVert x_n - x_m \\rVert \\le \\lVert x_n - x_m \\rVert_T$ and $\\lVert T x_n - T x_m \\rVert \\le \\lVert x_n - x_m \\rVert_T$. So $(x_n)$ and $(T x_n)$ are both Cauchy in $H$. Since $H$ is complete, there are $x, y \\in H$ with $x_n \\to x$ and $T x_n \\to y$. By the assumed property of $T$, $x \\in D$ and $T x = y$. Then $\\lVert x_n - x \\rVert_T^2 = \\lVert x_n - x \\rVert^2 + \\lVert T x_n - y \\rVert^2 \\to 0$. So $(x_n)$ converges to $x \\in D$ in $\\lVert \\cdot \\rVert_T$, and $D$ is a Hilbert space.",
    correctOption: null,
    numericValue: null,
    tolerance: null,
  },
  rubric: [
    {
      id: "r1",
      criterion:
        "Justifies that the graph formula is an inner product on $D$.",
      points: 1,
    },
    {
      id: "r2",
      criterion:
        "Shows that a Cauchy sequence for the new norm gives two Cauchy sequences in $H$.",
      points: 2,
    },
    {
      id: "r3",
      criterion: "Invokes completeness of $H$ to obtain both limits in $H$.",
      points: 1,
    },
    {
      id: "r4",
      criterion:
        "Applies the assumed property of $T$ to conclude that the limit lies in $D$.",
      points: 2,
    },
    {
      id: "r5",
      criterion: "Shows convergence in the new norm, not only in the norm of $H$.",
      points: 2,
    },
  ],
};

const keyed = ({
  kind,
  prompt,
  options,
  answerKey,
  rubric,
}: Exercise): TaskInput<"compareVariant">["original"] => ({
  kind,
  prompt,
  options,
  solution: answerKey.solution,
  rubric,
});

/** The comparison input for the recorded variant, with the Hilbert lesson. */
export function recordedComparison(
  lesson: TaskInput<"compareVariant">["lesson"],
  prerequisites: TaskInput<"compareVariant">["prerequisites"],
): TaskInput<"compareVariant"> {
  return {
    concept: {
      title: "Hilbert Space",
      summary:
        "A real or complex inner product space that is complete in the norm given by its inner product.",
      level: "grad",
    },
    lesson,
    prerequisites,
    original: keyed(PROOF_EXERCISE),
    variant: keyed(RECORDED_VARIANT),
  };
}
