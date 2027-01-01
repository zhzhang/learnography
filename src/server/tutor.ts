import { getDb } from "../db/client";
import {
  getProgress,
  listPrivateLessonExercises,
} from "../db/queries/exercises";
import { getConcept, listNeighbors } from "../db/queries/graph";
import {
  getLesson,
  getLessonSession,
  listCoreLessons,
  saveReadyCards,
} from "../db/queries/lessons";
import { LEARNER_ID } from "../domain/constants";
import { toSections, type StoredCards } from "../domain/lesson";
import { currentVersions } from "../domain/stuck";
import {
  applyTutorEdits,
  leaksSecret,
  TUTOR_REFUSAL,
  tutorText,
  ungradedSecrets,
  type AppliedTutorEdit,
} from "../domain/tutor";
import { runTask } from "../llm/run";
import { correctCards } from "./corrected-cards";
import { InputError } from "./exercises";
import type { Overrides } from "./lessons";

const MAX_QUESTION = 2000;
const MAX_HISTORY = 20;

export type TutorTurn = {
  reply: string;
  changes: { problem: string; section: number }[];
};

export type TutorAsk = {
  sessionId: string;
  question: string;
  history: { role: "learner" | "tutor"; text: string }[];
};

/**
 * Answers one tutor question. Card edits are saved on the lesson, then checked
 * again. Exercises are never rewritten, so an answered exercise keeps its key.
 */
export async function askTutor(
  { sessionId, question, history }: TutorAsk,
  { db = getDb(), run = runTask }: Overrides = {},
): Promise<TutorTurn> {
  const trimmed = question.trim();
  if (!trimmed) {
    throw new InputError("Write a question first.");
  }
  if (trimmed.length > MAX_QUESTION) {
    throw new InputError("That question is too long.");
  }

  const session = await getLessonSession(db, LEARNER_ID, sessionId);
  if (!session) {
    throw new InputError("This lesson session no longer exists.");
  }
  const lesson = await getLesson(db, session.lesson.id);
  if (!lesson?.cards) {
    throw new InputError("The lesson is not ready for questions yet.");
  }

  const [concept, prerequisites, plan, versions] = await Promise.all([
    getConcept(db, LEARNER_ID, lesson.conceptId),
    listNeighbors(db, lesson.conceptId, "prerequisites"),
    listCoreLessons(db, lesson.conceptId),
    listPrivateLessonExercises(db, lesson.id),
  ]);
  if (!concept) {
    throw new InputError("This concept no longer exists.");
  }

  const progress = await getProgress(
    db,
    LEARNER_ID,
    versions.map(({ id }) => id),
  );
  const current = currentVersions(
    versions.map((exercise) => ({
      id: exercise.id,
      variantOfId: exercise.variantOfId,
    })),
    progress,
  );
  const currentIds = new Set(current.map(({ id }) => id));
  const shown = versions.filter(({ id }) => currentIds.has(id));

  const tutorExercises = shown.map((exercise) => {
    const seen = progress[exercise.id];
    return {
      key: exercise.id,
      kind: exercise.kind,
      prompt: exercise.prompt,
      options: exercise.options,
      hints: exercise.hints,
      afterCard: exercise.afterCard,
      graded: (seen?.attempts ?? 0) > 0,
      attempts: seen?.attempts ?? 0,
      lastAnswer: seen?.latest?.answer ?? null,
    };
  });

  const output = await run("tutorLesson", {
    concept: {
      title: concept.title,
      summary: concept.summary,
      level: concept.level,
    },
    objective: lesson.objective,
    cards: toSections(lesson.cards),
    exercises: tutorExercises,
    history: history.slice(-MAX_HISTORY),
    question: trimmed,
  });

  const secrets = ungradedSecrets(
    shown.map((exercise) => ({
      id: exercise.id,
      graded: (progress[exercise.id]?.attempts ?? 0) > 0,
      solution: exercise.answerKey.solution,
      numericValue: exercise.answerKey.numericValue,
      correctOption: exercise.answerKey.correctOption,
      options: exercise.options,
    })),
  );
  if (leaksSecret(tutorText(output.reply, output.edits), secrets)) {
    return { reply: TUTOR_REFUSAL, changes: [] };
  }

  if (output.edits.length === 0 || lesson.status !== "ready") {
    return { reply: output.reply, changes: [] };
  }

  const edited = applyTutorEdits(lesson.cards, output.edits);
  if (edited.applied.length === 0) {
    return {
      reply: `${output.reply} I could not save a change to the lesson.`,
      changes: [],
    };
  }

  const index = plan.findIndex(({ id }) => id === lesson.id);
  let cards: StoredCards = edited.cards;
  try {
    const checked = await correctCards(
      {
        concept: {
          title: concept.title,
          summary: concept.summary,
          level: concept.level,
        },
        prerequisites: prerequisites.map((item) => item.title),
        objective: lesson.objective,
        earlierObjectives: plan
          .slice(0, Math.max(index, 0))
          .map(({ objective }) => objective),
      },
      cards,
      run,
    );
    if (checked) {
      cards = checked;
    }
  } catch (error) {
    console.warn(`The tutor's lesson change could not be re-checked:`, error);
  }

  if (!(await saveReadyCards(db, lesson.id, cards))) {
    throw new InputError("The lesson changed while the tutor was answering.");
  }

  return {
    reply: output.reply,
    changes: changesOf(edited.applied, lesson.cards, cards),
  };
}

function changesOf(
  applied: AppliedTutorEdit[],
  before: StoredCards,
  after: StoredCards,
): { problem: string; section: number }[] {
  const notes = applied.map(({ problem, section }) => ({ problem, section }));
  for (const correction of after.corrections.slice(before.corrections.length)) {
    if (!notes.some((note) => note.problem === correction.problem)) {
      notes.push({ problem: correction.problem, section: correction.section });
    }
  }
  return notes;
}