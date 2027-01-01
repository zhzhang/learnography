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
import {
  conceptEdges,
  concepts,
  detours,
  exercises,
  goals,
  learnerConcepts,
  lessons,
} from "../schema";
import type { RewritePlan } from "../../domain/refactor";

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
    await lockGraph(tx);
    return change(tx);
  });
}

/** Holds the graph lock on a transaction that is already open. */
export async function lockGraph(tx: Transaction): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${GRAPH_LOCK})`);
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

export function listEdges(db: Db | Transaction) {
  return db.select().from(conceptEdges);
}

/**
 * Writes the concept and edge changes of a confirmed refactor. The caller holds
 * the learner lock and the graph lock, and writes lessons in the same transaction.
 */
export async function writeRefactorGraph(
  tx: Transaction,
  plan: RewritePlan,
): Promise<void> {
  const created = plan.nodes.filter((node) => !node.existing);
  if (created.length > 0) {
    await tx.insert(concepts).values(
      created.map((concept) => ({
        id: concept.id,
        title: concept.title,
        aliases: concept.aliases,
        summary: concept.summary,
        level: concept.level,
        domain: concept.domain,
        slug: concept.slug,
        foundational: concept.foundational,
      })),
    );
  }

  for (const node of plan.nodes.filter((item) => item.existing)) {
    await tx
      .update(concepts)
      .set({
        title: node.title,
        slug: node.slug,
        aliases: node.aliases,
        summary: node.summary,
        level: node.level,
        domain: node.domain,
        foundational: node.foundational,
      })
      .where(eq(concepts.id, node.id));
  }
}

/** Replaces every edge after the rewritten concepts exist and the removed ones are gone. */
export async function writeRefactorEdges(
  tx: Transaction,
  edges: RewritePlan["edges"],
): Promise<void> {
  await tx.delete(conceptEdges);
  if (edges.length > 0) {
    await tx.insert(conceptEdges).values(edges);
  }
}

/** Moves leftover rows off a merged concept, then deletes it. Exercises must already have moved. */
export async function removeRefactorSources(
  tx: Transaction,
  removedIds: string[],
  mergeTargetId: string | null,
): Promise<void> {
  for (const sourceId of removedIds) {
    const targetId = mergeTargetId;
    if (!targetId) {
      throw new Error(`Removed concept ${sourceId} has no merge target.`);
    }
    await tx
      .update(lessons)
      .set({ conceptId: targetId })
      .where(eq(lessons.conceptId, sourceId));
    await tx
      .update(exercises)
      .set({ conceptId: targetId })
      .where(eq(exercises.conceptId, sourceId));
    await tx
      .update(detours)
      .set({ fromConceptId: targetId })
      .where(eq(detours.fromConceptId, sourceId));
    await tx
      .update(detours)
      .set({ toConceptId: targetId })
      .where(eq(detours.toConceptId, sourceId));
    await tx
      .update(goals)
      .set({ conceptId: targetId })
      .where(eq(goals.conceptId, sourceId));

    const [sourceProgress] = await tx
      .select()
      .from(learnerConcepts)
      .where(eq(learnerConcepts.conceptId, sourceId));
    const [targetProgress] = await tx
      .select()
      .from(learnerConcepts)
      .where(eq(learnerConcepts.conceptId, targetId));
    if (sourceProgress && !targetProgress) {
      await tx
        .update(learnerConcepts)
        .set({ conceptId: targetId })
        .where(eq(learnerConcepts.conceptId, sourceId));
    } else if (sourceProgress && targetProgress) {
      await tx
        .update(learnerConcepts)
        .set({
          state:
            targetProgress.state === "mastered" ||
            sourceProgress.state === "mastered"
              ? "mastered"
              : targetProgress.state === "learning" ||
                  sourceProgress.state === "learning"
                ? "learning"
                : targetProgress.state,
          fsrsCard: targetProgress.fsrsCard ?? sourceProgress.fsrsCard,
          dueAt: targetProgress.dueAt ?? sourceProgress.dueAt,
        })
        .where(eq(learnerConcepts.conceptId, targetId));
      await tx
        .delete(learnerConcepts)
        .where(eq(learnerConcepts.conceptId, sourceId));
    }
    await tx.delete(concepts).where(eq(concepts.id, sourceId));
  }
}
