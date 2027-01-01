import type { ExerciseKind, Level } from "./constants";
import { checkEdge, type Edge, normalizeName, toSlug } from "./graph";
import type { RefactorChange } from "../llm/tasks/propose-refactor";
import type { TaskOutput } from "../llm/tasks";

export type RewriteOutput = TaskOutput<"rewriteConcepts">;
export type RewriteLink = RewriteOutput["nodes"][number]["prerequisites"][number];

export type ScopeConcept = {
  id: string;
  title: string;
  summary: string;
  level: Level;
  aliases: string[];
  domain: string;
  prerequisites: string[];
  dependents: string[];
  lessons: { objective: string; sections: { title: string; body: string }[] }[];
  finishedExercises: { id: string; kind: ExerciseKind; prompt: string }[];
};

export type ScopeOther = { id: string; title: string; aliases: string[] };

export type FinishedExercise = {
  id: string;
  conceptId: string | null;
  kind: ExerciseKind;
  prompt: string;
};

export type ExercisePlacement = {
  exerciseId: string;
  fromConceptId: string | null;
  toConceptId: string | null;
  toTitle: string | null;
  fits: boolean;
  prompt: string;
  reason: string;
};

export type GraphConcept = {
  id: string;
  title: string;
  aliases: string[];
  summary: string;
  level: Level;
  domain: string;
};

export type GraphEdge = Edge & { reason: string };

export class RefactorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefactorError";
  }
}

export function graphFingerprint(input: {
  concepts: GraphConcept[];
  edges: GraphEdge[];
  lessons: { id: string; conceptId: string; objective: string }[];
}): string {
  return JSON.stringify({
    concepts: [...input.concepts]
      .map(({ id, title, aliases, summary, level, domain }) => ({
        id,
        title,
        aliases: [...aliases].sort(),
        summary,
        level,
        domain,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...input.edges]
      .map(({ prerequisiteId, conceptId, reason }) => ({
        prerequisiteId,
        conceptId,
        reason,
      }))
      .sort(
        (a, b) =>
          a.prerequisiteId.localeCompare(b.prerequisiteId) ||
          a.conceptId.localeCompare(b.conceptId),
      ),
    lessons: [...input.lessons]
      .map(({ id, conceptId, objective }) => ({ id, conceptId, objective }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}

export function describeChange(change: RefactorChange): string[] {
  const targets = change.targets.map(({ title }) => title).join(", ");
  return [`${change.kind}: ${targets}. ${change.reason}`];
}

/**
 * Turns the proposal's placement into a graph write. `newTitle` is resolved
 * after the new concepts exist. Both ids null means the exercise fits nowhere.
 */
export function placeFinishedExercise(
  exercise: FinishedExercise,
  placement: RefactorChange["exercises"][number],
  concepts: { id: string; title: string }[],
): ExercisePlacement {
  if (placement.existingConceptId === null && placement.newTitle === null) {
    return {
      exerciseId: exercise.id,
      fromConceptId: exercise.conceptId,
      toConceptId: null,
      toTitle: null,
      fits: false,
      prompt: exercise.prompt,
      reason: placement.reason,
    };
  }
  const target = placement.existingConceptId
    ? concepts.find(({ id }) => id === placement.existingConceptId)
    : concepts.find(
        ({ title }) =>
          normalizeName(title) === normalizeName(placement.newTitle ?? ""),
      );
  return {
    exerciseId: exercise.id,
    fromConceptId: exercise.conceptId,
    toConceptId: target?.id ?? null,
    toTitle: target?.title ?? placement.newTitle,
    fits: true,
    prompt: exercise.prompt,
    reason: placement.reason,
  };
}

export function describePlacements(placements: ExercisePlacement[]): string[] {
  return placements.map((placement) => {
    if (!placement.fits) {
      return `A finished exercise fits no remaining concept. Its attempt is kept: ${placement.prompt} ${placement.reason}`;
    }
    if (placement.toConceptId !== placement.fromConceptId) {
      return `A finished exercise moves to ${placement.toTitle}, and its score is kept: ${placement.prompt}`;
    }
    return `A finished exercise stays on ${placement.toTitle}, and its score is kept: ${placement.prompt}`;
  });
}

export type PlannedNode = {
  id: string;
  existing: boolean;
  title: string;
  aliases: string[];
  summary: string;
  level: Level;
  domain: string;
  slug: string;
  foundational: boolean;
};

export type RewritePlan = {
  nodes: PlannedNode[];
  removedIds: string[];
  edges: GraphEdge[];
  rewrittenIds: string[];
};

function resolveLink(
  link: RewriteLink,
  ids: Map<string, string>,
  path: string,
): string {
  if ((link.existingConceptId === null) === (link.newTitle === null)) {
    throw new RefactorError(`${path}: set exactly one of existingConceptId and newTitle.`);
  }
  if (link.existingConceptId) {
    const id = ids.get(link.existingConceptId);
    if (!id) {
      throw new RefactorError(`${path}: unknown concept ${link.existingConceptId}.`);
    }
    return id;
  }
  const id = ids.get(`new:${normalizeName(link.newTitle!)}`);
  if (!id) {
    throw new RefactorError(`${path}: no new node is named "${link.newTitle}".`);
  }
  return id;
}

/**
 * Turns one approved rewrite into graph writes. Edges that would cycle, loop or
 * duplicate are skipped, matching the other graph writes.
 */
export function planRewrite(input: {
  change: RefactorChange;
  rewrite: RewriteOutput;
  concepts: GraphConcept[];
  edges: GraphEdge[];
  createId?: () => string;
}): { plan: RewritePlan; skipped: string[] } {
  const createId = input.createId ?? (() => crypto.randomUUID());
  const { change, rewrite } = input;
  const targetIds = new Set(
    change.targets.flatMap(({ existingConceptId }) => existingConceptId ?? []),
  );
  const removedIds = change.sourceIds.filter((id) => !targetIds.has(id));
  const skipped: string[] = [];

  const nodes: PlannedNode[] = rewrite.nodes.map((node) => {
    if (!normalizeName(node.title)) {
      throw new RefactorError(`"${node.title}" is not a usable concept title.`);
    }
    const existing = node.existingConceptId !== null;
    const id = node.existingConceptId ?? createId();
    if (existing && !input.concepts.some((concept) => concept.id === id)) {
      throw new RefactorError(`Unknown concept ${id}.`);
    }
    return {
      id,
      existing,
      title: node.title,
      aliases: node.aliases,
      summary: node.summary,
      level: node.level,
      domain: node.domain,
      slug: toSlug(node.title),
      foundational: node.level === "middle",
    };
  });

  const remaining = input.concepts.filter(
    (concept) => !removedIds.includes(concept.id),
  );
  for (const node of nodes) {
    const clash = [...remaining, ...nodes].find(
      (other) => other.id !== node.id && toSlug(other.title) === node.slug,
    );
    if (clash) {
      throw new RefactorError(
        `"${node.title}" matches the existing concept "${clash.title}".`,
      );
    }
  }

  const ids = new Map<string, string>();
  for (const concept of remaining) {
    ids.set(concept.id, concept.id);
  }
  for (const node of nodes) {
    ids.set(node.id, node.id);
    if (!node.existing) {
      ids.set(`new:${normalizeName(node.title)}`, node.id);
    }
  }

  const rewritten = new Set(nodes.map(({ id }) => id));
  let edges = input.edges.filter(
    (edge) =>
      !removedIds.includes(edge.prerequisiteId) &&
      !removedIds.includes(edge.conceptId) &&
      !rewritten.has(edge.conceptId),
  );

  const add = (conceptId: string, links: RewriteLink[], path: string) => {
    for (const [i, link] of links.entries()) {
      const prerequisiteId = resolveLink(link, ids, `${path}[${i}]`);
      const edge = { prerequisiteId, conceptId, reason: link.reason };
      const problem = checkEdge(edge, edges);
      if (problem) {
        skipped.push(
          `Skipped the edge ${prerequisiteId} -> ${conceptId}: ${problem}`,
        );
      } else {
        edges = [...edges, edge];
      }
    }
  };

  rewrite.nodes.forEach((node, i) => {
    const planned = nodes[i];
    add(planned.id, node.prerequisites, `nodes[${i}].prerequisites`);
  });

  for (const [i, dependent] of rewrite.dependents.entries()) {
    edges = edges.filter(
      (edge) =>
        !(
          edge.conceptId === dependent.conceptId &&
          change.sourceIds.includes(edge.prerequisiteId)
        ),
    );
    add(dependent.conceptId, dependent.needs, `dependents[${i}].needs`);
  }

  return {
    plan: {
      nodes,
      removedIds,
      edges,
      rewrittenIds: nodes.map(({ id }) => id),
    },
    skipped,
  };
}
