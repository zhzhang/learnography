import { type Db, getDb } from "../db/client";
import {
  type Concept,
  insertPrerequisites,
  insertSeedTarget,
  listConcepts,
  listNeighbors,
} from "../db/queries/graph";
import { LEARNER_ID } from "../domain/constants";
import { prerequisiteLimit, SEED_LIMITS } from "../domain/graph";
import { runTask } from "../llm/run";
import type { ConceptProposal } from "../llm/tasks/shared";

/** For tests: replaces the database and the LLM entry point. */
type Overrides = { db?: Db; run?: typeof runTask };

/**
 * Generates the direct prerequisites of a concept, unless it already has them or
 * is foundational. Returns the number of new concepts.
 */
export async function expandConcept(
  concept: Concept,
  maxPrerequisites: number,
  { db = getDb(), run = runTask }: Overrides = {},
): Promise<number> {
  if (concept.expandedAt || concept.foundational) {
    return 0;
  }
  const existing = (await listConcepts(db))
    .filter(({ id }) => id !== concept.id)
    .map(({ id, title, aliases }) => ({ id, title, aliases }));
  const { prerequisites } = await run("expandGraph", {
    concept: {
      title: concept.title,
      summary: concept.summary,
      level: concept.level,
    },
    existing,
    maxPrerequisites,
  });

  const { created, rejected } = await insertPrerequisites(
    db,
    concept.id,
    prerequisites,
  );
  for (const { name, problem } of rejected) {
    console.warn(
      `Skipped the prerequisite "${name}" of "${concept.title}": ${problem}`,
    );
  }
  return created;
}

/**
 * Makes a concept a goal and adds two levels of prerequisites. Each concept is
 * saved as soon as it is ready, so seeding again continues after a failure.
 */
export async function seedGraph(
  input: { seedText: string; proposal: ConceptProposal },
  overrides: Overrides = {},
): Promise<Concept> {
  const { db = getDb() } = overrides;
  const { concept: target, created: isNew } = await insertSeedTarget(db, {
    ...input,
    learnerId: LEARNER_ID,
  });
  let created = isNew ? 1 : 0;
  created += await expandConcept(target, SEED_LIMITS.direct, overrides);

  const pending = (await listNeighbors(db, target.id, "prerequisites")).filter(
    (concept) => !concept.expandedAt && !concept.foundational,
  );
  // One at a time, so that each call can reuse the concepts of the previous one.
  for (const [i, concept] of pending.entries()) {
    const limit = prerequisiteLimit(
      created,
      pending.length - i,
      SEED_LIMITS.indirect,
    );
    if (limit < 1) {
      break;
    }
    try {
      created += await expandConcept(concept, limit, overrides);
    } catch (error) {
      // The target can be learned without this level, which can be added later.
      console.error(`Could not expand "${concept.title}":`, error);
    }
  }
  return target;
}
