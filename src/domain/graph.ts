export type NamedConcept = { id: string; title: string; aliases: string[] };
export type Edge = { prerequisiteId: string; conceptId: string };

/** Seeding creates the target and its nearby prerequisites, within these limits. */
export const SEED_LIMITS = {
  /** New concepts per seed, including the target. */
  concepts: 12,
  /** Prerequisites of the target. */
  direct: 4,
  /** Prerequisites of each direct prerequisite. */
  indirect: 3,
} as const;

/**
 * The form in which two names are compared. Symbols stay, because "C*-algebra"
 * and "C-algebra" are different concepts.
 */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\p{M}'’`$\\^_{}]/gu, "")
    .toLowerCase()
    .replace(/[\s\p{Pd}.,:;/()[\]]+/gu, " ")
    .trim();
}

/** Unique as long as no two concepts have the same normalized title. */
export function toSlug(title: string): string {
  return normalizeName(title).replaceAll(" ", "-");
}

/**
 * Finds the concept that a proposal duplicates, or null.
 *
 * One of the two titles must be involved. A shared alias alone is not enough:
 * "scalar product" is an alias of both Dot Product and Inner Product.
 */
export function findConcept<C extends NamedConcept>(
  proposal: { title: string; aliases: string[] },
  concepts: C[],
): C | null {
  const title = normalizeName(proposal.title);
  const aliases = new Set(proposal.aliases.map(normalizeName));
  return (
    concepts.find((c) => normalizeName(c.title) === title) ??
    concepts.find((c) => c.aliases.some((a) => normalizeName(a) === title)) ??
    concepts.find((c) => aliases.has(normalizeName(c.title))) ??
    null
  );
}

export type EdgeProblem = "self_edge" | "duplicate" | "cycle";

/** Says why an edge cannot join an acyclic graph, or null when it can. */
export function checkEdge(edge: Edge, edges: Edge[]): EdgeProblem | null {
  if (edge.prerequisiteId === edge.conceptId) {
    return "self_edge";
  }
  if (
    edges.some(
      (e) =>
        e.prerequisiteId === edge.prerequisiteId &&
        e.conceptId === edge.conceptId,
    )
  ) {
    return "duplicate";
  }
  return dependsOn(edge.prerequisiteId, edge.conceptId, edges) ? "cycle" : null;
}

/** Whether `conceptId` needs `targetId`, directly or through other concepts. */
export function dependsOn(conceptId: string, targetId: string, edges: Edge[]): boolean {
  const prerequisites = new Map<string, string[]>();
  for (const edge of edges) {
    const list = prerequisites.get(edge.conceptId);
    if (list) {
      list.push(edge.prerequisiteId);
    } else {
      prerequisites.set(edge.conceptId, [edge.prerequisiteId]);
    }
  }

  const seen = new Set<string>();
  const queue = [conceptId];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (id === targetId) {
      return true;
    }
    if (!seen.has(id)) {
      seen.add(id);
      queue.push(...(prerequisites.get(id) ?? []));
    }
  }
  return false;
}

/** The concept itself and every concept that builds on it, at any distance. */
export function downstreamOf(conceptId: string, edges: Edge[]): Set<string> {
  const found = new Set([conceptId]);
  // A set also visits the items that are added during the loop.
  for (const id of found) {
    for (const edge of edges) {
      if (edge.prerequisiteId === id) {
        found.add(edge.conceptId);
      }
    }
  }
  return found;
}

export type PrerequisiteProposal<New> = {
  existingConceptId: string | null;
  newConcept: New | null;
  reason: string;
};

export type RejectedPrerequisite = {
  name: string;
  problem: EdgeProblem | "unknown_concept" | "unusable_title";
};

/**
 * Decides which concepts and edges to insert for a list of proposals. Proposals
 * that break a rule are skipped and returned in `rejected`.
 */
export function planPrerequisites<
  New extends { title: string; aliases: string[] },
>(input: {
  conceptId: string;
  proposals: PrerequisiteProposal<New>[];
  concepts: NamedConcept[];
  edges: Edge[];
  createId: () => string;
}): {
  concepts: (New & { id: string })[];
  edges: (Edge & { reason: string })[];
  rejected: RejectedPrerequisite[];
} {
  const created: (New & { id: string })[] = [];
  const added: (Edge & { reason: string })[] = [];
  const rejected: RejectedPrerequisite[] = [];

  for (const { existingConceptId, newConcept, reason } of input.proposals) {
    const known = [...input.concepts, ...created];
    let match = known.find((concept) => concept.id === existingConceptId);
    if (!match && newConcept) {
      if (!normalizeName(newConcept.title)) {
        rejected.push({ name: newConcept.title, problem: "unusable_title" });
        continue;
      }
      match = findConcept(newConcept, known) ?? undefined;
      if (!match) {
        const concept = { ...newConcept, id: input.createId() };
        created.push(concept);
        match = concept;
      }
    }
    if (!match) {
      rejected.push({
        name: existingConceptId ?? "",
        problem: "unknown_concept",
      });
      continue;
    }

    const edge = { prerequisiteId: match.id, conceptId: input.conceptId };
    const problem = checkEdge(edge, [...input.edges, ...added]);
    if (problem) {
      rejected.push({ name: match.title, problem });
    } else {
      added.push({ ...edge, reason });
    }
  }
  return { concepts: created, edges: added, rejected };
}

/**
 * How many prerequisites the next concept may get, so that the seed stays within
 * its limit and the concepts after it still get a share.
 */
export function prerequisiteLimit(
  created: number,
  conceptsLeft: number,
  max: number,
): number {
  const remaining = SEED_LIMITS.concepts - created;
  return Math.min(max, Math.ceil(remaining / conceptsLeft));
}
