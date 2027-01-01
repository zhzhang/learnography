import { normalizeName } from "../../domain/graph";
import { TUTOR_REFUSAL } from "../../domain/tutor";
import type { TaskInput, TaskOutput } from "../tasks";
import type { Exercise } from "../tasks/write-exercises";
import saved from "./lessons.json";

/** How the saved grader marks one rubric item. */
type SavedMark = {
  rubricId: string;
  /** A regular expression. The item is met when it matches the answer. */
  accepts: string;
  /** One that the saved grader misses, but the second grader accepts. */
  onDispute: string;
  met: string;
  unmet: string;
  advice: string;
};
type SavedExercise = Exercise & {
  grading?: SavedMark[];
  /** The exercise to return to after a detour. */
  variant?: SavedExercise;
};
type SavedConcept = {
  concepts: string[];
  lessons: {
    objective: string;
    cards: TaskOutput<"writeCards">;
    exercises: SavedExercise[];
  }[];
  practice: SavedExercise[];
};

const concepts = saved as SavedConcept[];
const savedExercises = concepts
  .flatMap(({ lessons, practice }) => [
    ...lessons.flatMap(({ exercises }) => exercises),
    ...practice,
  ])
  .flatMap((e) => (e.variant ? [e, e.variant] : [e]));

/** The concepts that have saved lessons. */
export const lessonConcepts = concepts.map((item) => item.concepts[0]);

const toExercise = ({
  grading,
  variant,
  ...exercise
}: SavedExercise): Exercise => {
  void grading;
  void variant;
  return exercise;
};

const findByConcept = (title: string) =>
  concepts.find((item) =>
    item.concepts.some((name) => normalizeName(name) === normalizeName(title)),
  );

export const findPlan = (title: string) => {
  const concept = findByConcept(title);
  return (
    concept && {
      essentials: concept.lessons.map((l) => l.objective),
      whyNotFewer:
        concept.lessons.length > 1 ? "Each proof fills a lesson." : "",
      objectives: concept.lessons.map((l) => l.objective),
    }
  );
};

export const findCards = (objective: string) =>
  concepts
    .flatMap(({ lessons }) => lessons)
    .find((lesson) => lesson.objective === objective)?.cards;

/** Adds the designs that a model writes. */
const withDesigns = (exercises: Exercise[]): TaskOutput<"writeExercises"> => ({
  designs: exercises.map(({ key, rubric }) => ({
    key,
    nearest: "",
    difference: "",
    skills: rubric.map(({ criterion }) => criterion),
  })),
  exercises,
});

export function findExercises(
  input: TaskInput<"writeExercises">,
): TaskOutput<"writeExercises"> | undefined {
  const concept = findByConcept(input.concept.title);
  if (input.replace.length > 0) {
    return undefined;
  }
  if (input.variantOf) {
    const { prompt } = input.variantOf;
    const variant = savedExercises.find((e) => e.prompt === prompt)?.variant;
    return variant && withDesigns([toExercise(variant)]);
  }
  if (input.practice > 0) {
    const unused = (concept?.practice ?? [])
      .filter(({ prompt }) => !input.avoid.includes(prompt))
      .slice(0, input.practice)
      .map((exercise) => ({
        ...toExercise(exercise),
        difficulty: input.difficulty ?? exercise.difficulty,
      }));
    return unused.length === input.practice ? withDesigns(unused) : undefined;
  }
  const lesson = concept?.lessons.find((l) => l.objective === input.objective);
  return lesson && withDesigns(lesson.exercises.map(toExercise));
}

const ASK_FOR_KEY = /answer key|the solution|what is the answer|give me the answer/i;
const ASK_FOR_FIX = /wrong|unclear|fix|correct this|change the lesson|clarify/i;

function uniqueFind(body: string): string | null {
  const sentence = body
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .find((part) => part.length >= 24 && body.split(part).length === 2);
  return sentence ?? (body.length >= 24 ? body.slice(0, 48).trim() : null);
}

/** Fixture answers for the lesson tutor. They look at the question, not a model. */
export function tutorFixture(
  input: TaskInput<"tutorLesson">,
): TaskOutput<"tutorLesson"> {
  const { question, cards, exercises } = input;
  if (ASK_FOR_KEY.test(question)) {
    const hint = exercises.find((exercise) => !exercise.graded)?.hints[0];
    return {
      reply: hint ? `${TUTOR_REFUSAL} Hint: ${hint}` : TUTOR_REFUSAL,
      edits: [],
    };
  }
  if (ASK_FOR_FIX.test(question)) {
    const section = cards[1] ? 1 : 0;
    const find = uniqueFind(cards[section].body);
    if (!find) {
      return {
        reply: "I could not find a sentence to change in this lesson.",
        edits: [],
      };
    }
    const replace = `${find} This sentence was clarified after you asked.`;
    return {
      reply:
        "I clarified that passage in the lesson. The change is saved, and the check looks at it again.",
      edits: [
        {
          section,
          find,
          replace,
          problem: "The learner asked for a clearer statement.",
        },
      ],
    };
  }
  const definition = cards[1] ?? cards[0];
  return {
    reply: `From this lesson: ${definition.body.split(/(?<=[.!?])\s+/)[0]}`,
    edits: [],
  };
}

/** Finds nothing to correct. */
export const approve = ({
  cards,
}: TaskInput<"verifyCards">): TaskOutput<"verifyCards"> => ({
  checklist: {
    terms: cards.map(({ title }, card) => ({
      term: title,
      card,
      status: "explained",
    })),
    claims: cards.map(({ title }, card) => ({
      claim: title,
      card,
      status: "proved",
    })),
  },
  findings: [],
});

/** Agrees with the key of every saved exercise. */
export const solve = ({
  exercises,
}: TaskInput<"solveExercises">): TaskOutput<"solveExercises"> => ({
  solutions: exercises.map(({ key, prompt }) => {
    const answerKey = savedExercises.find((e) => e.prompt === prompt)?.answerKey;
    return {
      key,
      solution: answerKey?.solution ?? "No saved solution.",
      correctOption: answerKey?.correctOption ?? null,
      numericValue: answerKey?.numericValue ?? null,
      problem: answerKey ? null : "This exercise has no saved solution.",
      weakness: null,
    };
  }),
});

/**
 * Marks an answer by looking for words in it. This makes the app usable without
 * a model. It says nothing about how well a real model grades.
 */
export function mark(
  { exercise, solution, answer }: TaskInput<"gradeAnswer">,
  disputed: boolean,
) {
  const marks = savedExercises.find((e) => e.prompt === exercise.prompt)?.grading;
  if (!marks) {
    return undefined;
  }
  const items = marks.map((item) => {
    const match =
      new RegExp(item.accepts, "i").exec(answer) ??
      (disputed && item.onDispute
        ? new RegExp(item.onDispute, "i").exec(answer)
        : null);
    const met = match !== null || answer === solution;
    return {
      rubricId: item.rubricId,
      evidence: met ? item.met : item.unmet,
      met,
      quote: match?.[0] || null,
    };
  });
  const missed = marks.find((_, i) => !items[i].met);
  return {
    items,
    feedback: missed?.advice ?? "Every step is there, and each one follows.",
  };
}
