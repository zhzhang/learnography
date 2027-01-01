import { normalizeName } from "../../domain/graph";
import type { TaskInput, TaskOutput } from "../tasks";
import type { RefactorChange } from "../tasks/propose-refactor";

const SPLIT = /split|own topic|separate (concept|topic)|its own|extract/i;
const MERGE = /\bmerge\b|\bcombine\b/i;
const REVISE = /\brevise\b|\brewrite\b|\brename\b/i;

function findMentioned(
  request: string,
  concepts: TaskInput<"proposeRefactor">["concepts"],
) {
  const text = normalizeName(request);
  return (
    concepts.find((concept) => text.includes(normalizeName(concept.title))) ??
    concepts[0] ??
    null
  );
}

function extractedTitle(request: string, sourceTitle: string): string {
  const named = request.match(
    /([A-Z][\w'’-]*(?:\s+[A-Za-z][\w'’-]*){0,4})\s+should be its own/i,
  );
  if (named?.[1] && normalizeName(named[1]) !== normalizeName(sourceTitle)) {
    return named[1].trim();
  }
  if (/parseval/i.test(request)) {
    return "Parseval's Identity";
  }
  if (/distance from zero/i.test(request)) {
    return "Distance From Zero";
  }
  if (/nearest point|orthogonal/i.test(request)) {
    return "Nearest Point";
  }
  return `${sourceTitle} Detail`;
}

function mentions(prompt: string, title: string): boolean {
  const needle = normalizeName(title);
  return needle.length > 0 && normalizeName(prompt).includes(needle);
}

/** Places every finished exercise of the sources. Fixture mode only. */
function placeExercises(
  change: Omit<RefactorChange, "exercises">,
  input: TaskInput<"proposeRefactor">,
): RefactorChange["exercises"] {
  const sources = input.concepts.filter(({ id }) =>
    change.sourceIds.includes(id),
  );
  const remaining = [
    ...input.concepts.filter(
      (concept) =>
        !change.sourceIds.includes(concept.id) ||
        change.targets.some((target) => target.existingConceptId === concept.id),
    ),
    ...input.others,
  ];
  return sources.flatMap((source) =>
    source.finishedExercises.map((exercise) => {
      const created = change.targets.find(
        (target) =>
          target.existingConceptId === null &&
          mentions(exercise.prompt, target.title),
      );
      if (created) {
        return {
          exerciseId: exercise.id,
          existingConceptId: null,
          newTitle: created.title,
          reason: `It tests ${created.title}.`,
        };
      }
      const kept = remaining.find(
        (concept) =>
          mentions(exercise.prompt, concept.title) ||
          concept.aliases.some((alias) => mentions(exercise.prompt, alias)),
      );
      if (kept) {
        return {
          exerciseId: exercise.id,
          existingConceptId: kept.id,
          newTitle: null,
          reason: `It still tests ${kept.title}.`,
        };
      }
      if (/complex number|fits no remaining/i.test(exercise.prompt)) {
        return {
          exerciseId: exercise.id,
          existingConceptId: null,
          newTitle: null,
          reason: "It tests a topic that no remaining concept covers.",
        };
      }
      return {
        exerciseId: exercise.id,
        existingConceptId: source.id,
        newTitle: null,
        reason: `It still tests ${source.title}.`,
      };
    }),
  );
}

/** Fixture answers for `proposeRefactor`. They look at the request, not a model. */
export function proposeRefactorFixture(
  input: TaskInput<"proposeRefactor">,
): TaskOutput<"proposeRefactor"> {
  const { request, concepts } = input;
  const source = findMentioned(request, concepts);
  if (!source) {
    return {
      reply: "There is no concept in the graph to change yet.",
      changes: [],
    };
  }

  if (SPLIT.test(request)) {
    const title = extractedTitle(request, source.title);
    const change = {
      kind: (source.lessons.length > 1 ? "extract" : "split") as
        | "extract"
        | "split",
      sourceIds: [source.id],
      targets: [
        {
          existingConceptId: source.id,
          title: source.title,
          covers: `${source.title} keeps its main topic.`,
        },
        {
          existingConceptId: null,
          title,
          covers: `${title} is taught as its own topic.`,
        },
      ],
      reason: `${title} is a topic of its own.`,
    };
    return {
      reply: `I can take ${title} out of ${source.title}. Confirm the change before anything is rewritten.`,
      changes: [{ ...change, exercises: placeExercises(change, input) }],
    };
  }

  if (MERGE.test(request) && concepts.length >= 2) {
    const other =
      concepts.find((concept) => concept.id !== source.id) ?? concepts[1];
    const change = {
      kind: "merge" as const,
      sourceIds: [source.id, other.id],
      targets: [
        {
          existingConceptId: source.id,
          title: source.title,
          covers: `${source.title} keeps the shared topic.`,
        },
      ],
      reason: "The two names are the same topic.",
    };
    return {
      reply: `I can merge ${other.title} into ${source.title}. Confirm the change first.`,
      changes: [{ ...change, exercises: placeExercises(change, input) }],
    };
  }

  if (REVISE.test(request)) {
    const change = {
      kind: "revise" as const,
      sourceIds: [source.id],
      targets: [
        {
          existingConceptId: source.id,
          title: source.title,
          covers: `${source.title} keeps its topic, with a clearer write-up.`,
        },
      ],
      reason: "The title stays, and the lessons are rewritten.",
    };
    return {
      reply: `I can revise ${source.title}. Confirm the change first.`,
      changes: [{ ...change, exercises: placeExercises(change, input) }],
    };
  }

  return {
    reply:
      "I can split, extract, merge or revise concepts when you ask for that. Nothing has changed.",
    changes: [],
  };
}

/** Fixture rewrite of one approved change. */
export function rewriteConceptsFixture(
  input: TaskInput<"rewriteConcepts">,
): TaskOutput<"rewriteConcepts"> {
  const { concepts, others, change } = input;
  const listed = [...concepts, ...others];
  const written = change.targets.filter(
    ({ existingConceptId }) =>
      existingConceptId === null || change.sourceIds.includes(existingConceptId),
  );
  const source = concepts.find(({ id }) => id === change.sourceIds[0]);
  const nodes = written.map((target) => {
    const current = concepts.find(({ id }) => id === target.existingConceptId);
    const prerequisites =
      target.existingConceptId === null && source
        ? [
            {
              existingConceptId: source.id,
              newTitle: null,
              reason: `${target.title} is stated from ${source.title}.`,
            },
          ]
        : (current?.prerequisites ?? []).map((id) => ({
            existingConceptId: id,
            newTitle: null,
            reason: "This prerequisite still applies.",
          }));
    return {
      existingConceptId: target.existingConceptId,
      title: target.title,
      aliases: current?.aliases ?? [],
      summary: target.covers,
      level: current?.level ?? source?.level ?? "undergrad",
      domain: current?.domain ?? source?.domain ?? "mathematics",
      prerequisites,
    };
  });

  const sourceIds = new Set(change.sourceIds);
  const dependentIds = [
    ...new Set(
      concepts
        .filter(({ id }) => sourceIds.has(id))
        .flatMap(({ dependents }) => dependents),
    ),
  ].filter((id) => !sourceIds.has(id));

  return {
    nodes,
    dependents: dependentIds.map((conceptId) => ({
      conceptId,
      needs: change.targets.slice(0, 1).map((target) =>
        target.existingConceptId
          ? {
              existingConceptId: target.existingConceptId,
              newTitle: null,
              reason: `${listed.find(({ id }) => id === conceptId)?.title ?? "This concept"} still needs ${target.title}.`,
            }
          : {
              existingConceptId: null,
              newTitle: target.title,
              reason: `This concept now needs ${target.title}.`,
            },
      ),
    })),
  };
}

function padCards(
  material: { title: string; body: string }[],
): TaskOutput<"rewriteLesson">["cards"] {
  const cards = material
    .filter(({ body }) => body.trim())
    .slice(0, 5)
    .map(({ title, body }) => ({
      title: title || "Card",
      body,
    }));
  while (cards.length < 3) {
    cards.push({
      title: `Point ${cards.length + 1}`,
      body: material[0]?.body || "The rewritten lesson keeps the earlier idea.",
    });
  }
  return cards;
}

/** Uses saved cards when the objective is known, otherwise the old material. */
export function rewriteLessonFixture(
  input: TaskInput<"rewriteLesson">,
  saved: TaskOutput<"writeCards"> | undefined,
): TaskOutput<"rewriteLesson"> {
  if (saved) {
    return saved;
  }
  const material = input.material;
  return {
    hook: material[0]?.body || `This lesson rewrites ${input.concept.title}.`,
    cards: padCards(material.slice(1, -1).length > 0 ? material.slice(1, -1) : material),
    recap: material.at(-1)?.body || `${input.concept.title} is now its own lesson.`,
    nextPreview: input.nextObjective,
  };
}
