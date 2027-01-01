import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { LearnerConceptState } from "../../domain/constants";
import {
  dependsOn,
  downstreamOf,
  findConcept,
  normalizeName,
  planPrerequisites,
  type PrerequisiteProposal,
  type RejectedPrerequisite,
  toSlug,
} from "../../domain/graph";
import type { ConceptProposal } from "../../llm/tasks/shared";
import type { Db, Transaction } from "../client";
import { conceptEdges, concepts, goals, learnerConcepts } from "../schema";

/** Any fixed number works, as long as nothing else takes the same lock. */
export const GRAPH_LOCK = 7_275_001;

/**
 * Runs a change to the graph alone. Each rule depends on the whole graph, so two
 * inserts that are valid separately could create a duplicate or a cycle.
 */
function withGraphLock<T>(
  db: Db | Transaction,
  change: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${GRAPH_LOCK})`);
    return change(tx);
  });
}

export type Concept = typeof concepts.$inferSelect;

/** All concepts, oldest first. */
export function listConcepts(db: Db | Transaction): Promise<Concept[]> {
  return db
    .select()
    .from(concepts)
    .orderBy(asc(concepts.createdAt), asc(concepts.slug));
}

const toRow = (proposal: ConceptProposal) => ({
  title: proposal.title,
  aliases: proposal.aliases,
  summary: proposal.summary,
  level: proposal.level,
  domain: proposal.domain,
  slug: toSlug(proposal.title),
  foundational: proposal.level === "middle",
});

/** Finds or creates the concept and makes it an active goal. */
export function insertSeedTarget(
  db: Db,
  input: { learnerId: string; seedText: string; proposal: ConceptProposal },
): Promise<{ concept: Concept; created: boolean }> {
  const { learnerId, seedText, proposal } = input;
  if (!normalizeName(proposal.title)) {
    throw new Error(`"${proposal.title}" is not a usable concept title.`);
  }

  return withGraphLock(db, async (tx) => {
    const existing = findConcept(proposal, await listConcepts(tx));
    const concept =
      existing ??
      (await tx.insert(concepts).values(toRow(proposal)).returning())[0];

    const activeGoal = await tx
      .select({ id: goals.id })
      .from(goals)
      .where(
        and(
          eq(goals.learnerId, learnerId),
          eq(goals.conceptId, concept.id),
          eq(goals.status, "active"),
        ),
      )
      .limit(1);
    if (activeGoal.length === 0) {
      await tx
        .insert(goals)
        .values({ learnerId, seedText, conceptId: concept.id });
    }
    return { concept, created: existing === null };
  });
}

async function insertPlan(
  tx: Transaction,
  plan: Pick<
    ReturnType<typeof planPrerequisites<ConceptProposal>>,
    "concepts" | "edges"
  >,
): Promise<void> {
  if (plan.concepts.length > 0) {
    await tx
      .insert(concepts)
      .values(plan.concepts.map((c) => ({ id: c.id, ...toRow(c) })));
  }
  if (plan.edges.length > 0) {
    await tx.insert(conceptEdges).values(plan.edges);
  }
}

/**
 * Finds or creates the concept that a detour goes to, and connects it. Returns
 * null when the graph rules do not allow it upstream of `conceptId`.
 */
export function insertDetourTarget(
  db: Db | Transaction,
  conceptId: string,
  proposal: PrerequisiteProposal<ConceptProposal>,
): Promise<Concept | null> {
  return withGraphLock(db, async (tx) => {
    const existing = await listConcepts(tx);
    const edges = await tx.select().from(conceptEdges);
    const match =
      existing.find(({ id }) => id === proposal.existingConceptId) ??
      (proposal.newConcept && findConcept(proposal.newConcept, existing));
    if (
      match &&
      match.id !== conceptId &&
      dependsOn(conceptId, match.id, edges)
    ) {
      // Already upstream. A direct edge would only repeat the longer path.
      return match;
    }

    const plan = planPrerequisites({
      conceptId,
      proposals: [proposal],
      concepts: existing,
      edges,
      createId: () => crypto.randomUUID(),
    });
    for (const { name, problem } of plan.rejected) {
      console.warn(`Skipped the detour to "${name}": ${problem}`);
    }
    if (plan.edges.length === 0) {
      return null;
    }
    await insertPlan(tx, plan);
    const [target] = await tx
      .select()
      .from(concepts)
      .where(eq(concepts.id, plan.edges[0].prerequisiteId));
    return target;
  });
}

/**
 * Adds the prerequisites of a concept and marks it expanded. Does nothing when a
 * parallel request expanded the concept first.
 */
export function insertPrerequisites(
  db: Db,
  conceptId: string,
  proposals: PrerequisiteProposal<ConceptProposal>[],
): Promise<{ created: number; rejected: RejectedPrerequisite[] }> {
  return withGraphLock(db, async (tx) => {
    const existing = await listConcepts(tx);
    const concept = existing.find((c) => c.id === conceptId);
    if (!concept) {
      throw new Error(`Concept ${conceptId} does not exist.`);
    }
    if (concept.expandedAt || concept.foundational) {
      return { created: 0, rejected: [] };
    }

    const plan = planPrerequisites({
      conceptId,
      proposals,
      concepts: existing,
      edges: await tx.select().from(conceptEdges),
      createId: () => crypto.randomUUID(),
    });
    await insertPlan(tx, plan);
    await tx
      .update(concepts)
      .set({ expandedAt: sql`now()` })
      .where(eq(concepts.id, conceptId));
    return { created: plan.concepts.length, rejected: plan.rejected };
  });
}

export type Neighbor = Concept & { reason: string };

/** The direct prerequisites or the direct dependents of a concept. */
export async function listNeighbors(
  db: Db,
  conceptId: string,
  direction: "prerequisites" | "dependents",
): Promise<Neighbor[]> {
  const { prerequisiteId } = conceptEdges;
  const [near, far] =
    direction === "prerequisites"
      ? [conceptEdges.conceptId, prerequisiteId]
      : [prerequisiteId, conceptEdges.conceptId];
  const rows = await db
    .select({ concept: concepts, reason: conceptEdges.reason })
    .from(conceptEdges)
    .innerJoin(concepts, eq(concepts.id, far))
    .where(eq(near, conceptId))
    .orderBy(asc(concepts.createdAt), asc(concepts.title));
  return rows.map(({ concept, reason }) => ({ ...concept, reason }));
}

export async function getConcept(
  db: Db,
  learnerId: string,
  conceptId: string,
): Promise<
  (Concept & { state: LearnerConceptState; dueAt: Date | null }) | null
> {
  const [row] = await db
    .select({
      concept: concepts,
      state: learnerConcepts.state,
      dueAt: learnerConcepts.dueAt,
    })
    .from(concepts)
    .leftJoin(
      learnerConcepts,
      and(
        eq(learnerConcepts.conceptId, concepts.id),
        eq(learnerConcepts.learnerId, learnerId),
      ),
    )
    .where(eq(concepts.id, conceptId));
  return row
    ? { ...row.concept, state: row.state ?? "unknown", dueAt: row.dueAt }
    : null;
}

/** What a diagnosis may and may not name as a prerequisite of a concept. */
export async function splitByDirection(
  db: Db,
  conceptId: string,
): Promise<{ existing: Concept[]; downstream: Concept[] }> {
  const [all, edges] = await Promise.all([
    listConcepts(db),
    db.select().from(conceptEdges),
  ]);
  const later = downstreamOf(conceptId, edges);
  return {
    existing: all.filter(({ id }) => !later.has(id)),
    downstream: all.filter(({ id }) => later.has(id)),
  };
}

export type ActiveGoal = {
  conceptId: string;
  title: string;
  state: LearnerConceptState;
};

/** Newest first. */
export async function listActiveGoals(
  db: Db,
  learnerId: string,
): Promise<ActiveGoal[]> {
  const rows = await db
    .select({
      conceptId: concepts.id,
      title: concepts.title,
      state: learnerConcepts.state,
    })
    .from(goals)
    .innerJoin(concepts, eq(concepts.id, goals.conceptId))
    .leftJoin(
      learnerConcepts,
      and(
        eq(learnerConcepts.conceptId, concepts.id),
        eq(learnerConcepts.learnerId, learnerId),
      ),
    )
    .where(and(eq(goals.learnerId, learnerId), eq(goals.status, "active")))
    .orderBy(desc(goals.createdAt));
  return rows.map((row) => ({ ...row, state: row.state ?? "unknown" }));
}

export type GraphMap = {
  nodes: {
    id: string;
    title: string;
    state: LearnerConceptState;
    isGoal: boolean;
  }[];
  edges: { prerequisiteId: string; conceptId: string }[];
};

export async function getGraphMap(
  db: Db,
  learnerId: string,
): Promise<GraphMap> {
  const [nodes, edges, activeGoals] = await Promise.all([
    db
      .select({
        id: concepts.id,
        title: concepts.title,
        state: learnerConcepts.state,
      })
      .from(concepts)
      .leftJoin(
        learnerConcepts,
        and(
          eq(learnerConcepts.conceptId, concepts.id),
          eq(learnerConcepts.learnerId, learnerId),
        ),
      )
      .orderBy(asc(concepts.createdAt), asc(concepts.slug)),
    db
      .select({
        prerequisiteId: conceptEdges.prerequisiteId,
        conceptId: conceptEdges.conceptId,
      })
      .from(conceptEdges),
    listActiveGoals(db, learnerId),
  ]);
  const goalIds = new Set(activeGoals.map((goal) => goal.conceptId));
  // An edge can be newer than the node query. The layout needs both of its ends.
  const ids = new Set(nodes.map((node) => node.id));
  return {
    nodes: nodes.map((node) => ({
      ...node,
      state: node.state ?? "unknown",
      isGoal: goalIds.has(node.id),
    })),
    edges: edges.filter(
      (edge) => ids.has(edge.prerequisiteId) && ids.has(edge.conceptId),
    ),
  };
}
