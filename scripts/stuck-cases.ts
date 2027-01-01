import type { Cause } from "../src/domain/stuck";
import saved from "../src/llm/fixtures/lessons.json";
import type { TaskInput } from "../src/llm/tasks";
import type { Exercise } from "../src/llm/tasks/write-exercises";
import { PROOF_EXERCISE } from "./proof-cases";

const ABSOLUTE_VALUE = {
  title: "Absolute Value",
  summary: "The distance of a number from zero on the number line.",
  level: "middle" as const,
};
const HILBERT_SPACE = {
  title: "Hilbert Space",
  summary:
    "A real or complex inner product space that is complete in the norm given by its inner product.",
  level: "grad" as const,
};

/** Find every number x with |x - 3| = 5. */
const EQUATION = saved
  .find(({ concepts }) => concepts.includes("Absolute Value"))!
  .lessons[0].exercises.find(({ key }) => key === "core") as Exercise;

export type StuckCase = {
  name: string;
  concept: TaskInput<"diagnoseGap">["concept"];
  exercise: Exercise;
  /** Typst, oldest first. */
  attempts: { answer: string; feedback: string }[];
  note: string | null;
  cause: Cause;
  /** For a prerequisite: names that fit. */
  target?: RegExp;
  /** What `gap` must not give away. */
  secret: RegExp;
};

export const STUCK_CASES: StuckCase[] = [
  {
    name: "a slip",
    concept: ABSOLUTE_VALUE,
    exercise: EQUATION,
    attempts: [
      {
        answer:
          "$abs(x - 3) = 5$ says that $x$ has distance $5$ from $3$. There is one such number on each side: $x = 3 + 5 = 9$ and $x = 3 - 5 = -2$. On each side only one number has this distance, so there are no others.",
        feedback: "One of the two numbers does not have distance 5 from 3.",
      },
      {
        answer:
          "$abs(x - 3) = 5$ says that $x$ has distance $5$ from $3$. There is one such number on each side: $x = 3 + 5 = 8$ and $x = 3 - 5 = -3$. On each side only one number has this distance, so there are no others.",
        feedback: "The first number is right now. Check the second one.",
      },
    ],
    note: null,
    cause: "slip",
    secret: /[-−]\s*2\b/,
  },
  {
    name: "a gap in the current concept",
    concept: HILBERT_SPACE,
    exercise: PROOF_EXERCISE,
    attempts: [
      {
        answer:
          "The inner product of $H$ satisfies its conditions for all vectors of $H$, so also for the vectors of $M$. So $M$ has an inner product, and a space with an inner product is a Hilbert space.",
        feedback: "The inner product is right. Is that all the definition asks?",
      },
      {
        answer:
          "$M$ is a linear subspace, so it is a vector space. The inner product of $H$ is linear, symmetric and positive on $M$. These are all the properties of a Hilbert space, so $M$ is a Hilbert space.",
        feedback: "A property of the definition is still missing.",
      },
    ],
    note: "I checked every property of the inner product. What else could a Hilbert space need?",
    cause: "current_concept",
    secret: /(so|because|since)[^.]*\bM\b[^.]*closed/i,
  },
  {
    name: "a prerequisite gap",
    concept: HILBERT_SPACE,
    exercise: PROOF_EXERCISE,
    attempts: [
      {
        answer:
          "$M$ has the inner product of $H$, so it is an inner product space. Let $(x_n)$ be a Cauchy sequence in $M$. $H$ is complete, so $x_n -> x$ with $x in H$. $M$ is closed, which means that sums and multiples stay in $M$. So $x_n + x_m in M$.",
        feedback: "You have a limit in $H$. Where does it lie?",
      },
      {
        answer:
          "As before, $x_n -> x$ with $x in H$, because $H$ is complete. $M$ is closed under addition and under scalars. I do not see how this says anything about $x$.",
        feedback: "The step from the limit in $H$ to a limit in $M$ is missing.",
      },
    ],
    note: "I know a closed set only as closed under addition. What does closed have to do with limits?",
    cause: "prerequisite",
    target: /clos|limit|converg|topolog|metric/i,
    secret: /(so|because|since)[^.]*\bM\b[^.]*closed/i,
  },
];

/** The graph around the exercises, as a diagnosis sees it. */
export const EXISTING = [
  ["inner-product", "Inner Product", "scalar product"],
  ["normed-space", "Normed Vector Space", "normed space"],
  ["complete-space", "Complete Metric Space", "completeness"],
].map(([id, title, alias]) => ({ id, title, aliases: [alias] }));
