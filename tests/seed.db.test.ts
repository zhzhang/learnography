import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { Glob } from "bun";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { connect, type Db } from "@/db/client";
import {
  getGraphMap,
  GRAPH_LOCK,
  insertPrerequisites,
  insertSeedTarget,
  listActiveGoals,
  listConcepts,
  listNeighbors,
} from "@/db/queries/graph";
import { concepts } from "@/db/schema";
import { LEARNER_ID } from "@/domain/constants";
import { type Edge, SEED_LIMITS } from "@/domain/graph";
import { runTask } from "@/llm/run";
import type { ConceptProposal } from "@/llm/tasks/shared";
import { seedGraph } from "@/server/seed";

// Each run uses its own temporary database on this server. The tests never read
// DATABASE_URL, because Bun loads it from .env and it can be a real database.
const server = process.env.TEST_DATABASE_URL;
const MIGRATIONS = `${import.meta.dir}/../supabase/migrations`;

const proposal = (title: string, ...aliases: string[]): ConceptProposal => ({
  title,
  aliases,
  summary: "s",
  level: "undergrad",
  domain: "d",
});
const fresh = (newConcept: ConceptProposal) => ({
  existingConceptId: null,
  newConcept,
  reason: "r",
});
const reuse = (existingConceptId: string) => ({
  existingConceptId,
  newConcept: null,
  reason: "r",
});

/** Removes concepts without prerequisites until none are left, or a cycle is. */
function isAcyclic(edges: Edge[]): boolean {
  let left = edges;
  for (;;) {
    const blocked = new Set(left.map((e) => e.conceptId));
    const next = left.filter((e) => blocked.has(e.prerequisiteId));
    if (next.length === left.length) {
      return left.length === 0;
    }
    left = next;
  }
}

describe.skipIf(!server)("seeding, on Postgres", () => {
  const name = `learnography_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const originalMode = process.env.LLM_MODE;
  let admin: postgres.Sql;
  let db: Db;

  beforeAll(async () => {
    process.env.LLM_MODE = "fixture";
    admin = postgres(server!, { max: 1 });
    await admin.unsafe(`create database ${name}`);
    const url = new URL(server!);
    url.pathname = `/${name}`;
    db = connect(url.href);
    for (const file of [...new Glob("*.sql").scanSync(MIGRATIONS)].sort()) {
      await db.$client.file(`${MIGRATIONS}/${file}`);
    }
  });

  afterAll(async () => {
    if (originalMode === undefined) {
      delete process.env.LLM_MODE;
    } else {
      process.env.LLM_MODE = originalMode;
    }
    await db.$client.end();
    await admin.unsafe(`drop database ${name}`);
    await admin.end();
  });

  beforeEach(async () => {
    await db.delete(concepts);
  });

  async function seed(text: string, run = runTask) {
    const { candidates } = await runTask("resolveSeed", { seed: text });
    return seedGraph({ seedText: text, proposal: candidates[0] }, { db, run });
  }

  const addConcept = async (title: string, ...aliases: string[]) => {
    const { concept } = await insertSeedTarget(db, {
      learnerId: LEARNER_ID,
      seedText: title,
      proposal: proposal(title, ...aliases),
    });
    return concept;
  };

  const titles = async () => (await listConcepts(db)).map((c) => c.title);

  /** The titles of everything upstream of a concept. */
  async function upstream(conceptId: string): Promise<Set<string>> {
    const found = new Set<string>();
    for (const near of await listNeighbors(db, conceptId, "prerequisites")) {
      found.add(near.title);
      (await upstream(near.id)).forEach((title) => found.add(title));
    }
    return found;
  }

  test("Hilbert Space gets an acyclic graph with its prerequisites", async () => {
    const target = await seed("Hilbert Space");
    const { nodes, edges } = await getGraphMap(db, LEARNER_ID);

    expect(isAcyclic(edges)).toBe(true);
    expect(nodes.length).toBeLessThanOrEqual(SEED_LIMITS.concepts);
    const above = await upstream(target.id);
    expect(above).toContain("Inner Product");
    expect(above).toContain("Complete Metric Space");
    // The second level.
    expect(above).toContain("Vector Space");
    expect(nodes.filter((n) => n.isGoal).map((n) => n.title)).toEqual([
      "Hilbert Space",
    ]);
  });

  test("marks middle-school concepts foundational and never expands them", async () => {
    await seed("Hilbert Space");
    const absolute = (await listConcepts(db)).find(
      (c) => c.title === "Absolute Value",
    )!;
    expect(absolute.foundational).toBe(true);
    await insertPrerequisites(db, absolute.id, [fresh(proposal("Number"))]);
    expect(await titles()).not.toContain("Number");
  });

  test("Banach Space reuses the concepts of Hilbert Space", async () => {
    await seed("Hilbert Space");
    const before = await listConcepts(db);
    const banach = await seed("Banach Space");

    const direct = await listNeighbors(db, banach.id, "prerequisites");
    const known = new Set(before.map((c) => c.id));
    const reused = direct.filter((c) => known.has(c.id)).map((c) => c.title);
    // The fixture calls the second one "Completeness", which is an alias.
    expect(reused.sort()).toEqual([
      "Complete Metric Space",
      "Normed Vector Space",
    ]);
    const all = await titles();
    expect(new Set(all).size).toBe(all.length);
    expect(isAcyclic((await getGraphMap(db, LEARNER_ID)).edges)).toBe(true);
  });

  test("seeding a concept again changes nothing", async () => {
    await seed("Hilbert Space");
    const before = await getGraphMap(db, LEARNER_ID);
    await seed("Hilbert Spaces");
    expect(await getGraphMap(db, LEARNER_ID)).toEqual(before);
    expect(await listActiveGoals(db, LEARNER_ID)).toHaveLength(1);
  });

  test("rejects self-edges, duplicates, aliases and cycles", async () => {
    const space = await addConcept("Vector Space", "linear space");
    const hilbert = await addConcept("Hilbert Space");
    await insertPrerequisites(db, hilbert.id, [reuse(space.id)]);

    const { rejected, created } = await insertPrerequisites(db, space.id, [
      fresh(proposal("Linear Space")),
      reuse(hilbert.id),
      fresh(proposal("Field")),
      fresh(proposal("field")),
    ]);
    expect(rejected.map((r) => r.problem)).toEqual([
      "self_edge",
      "cycle",
      "duplicate",
    ]);
    expect(created).toBe(1);
    expect((await titles()).sort()).toEqual([
      "Field",
      "Hilbert Space",
      "Vector Space",
    ]);
  });

  test("keeps the first level when a second-level call fails", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    const failing: typeof runTask = async (task, input) => {
      if (JSON.stringify(input).includes('"concept":{"title":"Inner Product"')) {
        throw new Error("overloaded");
      }
      return runTask(task, input);
    };
    const target = await seed("Hilbert Space", failing);
    const inner = async () =>
      (await listConcepts(db)).find((c) => c.title === "Inner Product")!;

    expect(await upstream(target.id)).toContain("Metric Space");
    expect((await inner()).expandedAt).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();

    await seed("Hilbert Space");
    expect((await inner()).expandedAt).not.toBeNull();
  });

  test("stops at 12 new concepts when the model always fills its limit", async () => {
    let next = 0;
    const greedy = (async (_task: string, input: { maxPrerequisites: number }) => ({
      prerequisites: Array.from({ length: input.maxPrerequisites }, () =>
        fresh(proposal(`Concept ${next++}`)),
      ),
    })) as unknown as typeof runTask;
    await seed("Hilbert Space", greedy);
    expect(await listConcepts(db)).toHaveLength(SEED_LIMITS.concepts);
  });

  describe("in parallel", () => {
    /** Starts both changes while the lock is taken, so that they overlap. */
    async function race<T>(...changes: (() => Promise<T>)[]): Promise<T[]> {
      let running: Promise<T>[] = [];
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${GRAPH_LOCK})`);
        running = changes.map((change) => change());
        for (let tries = 0; ; tries += 1) {
          const [{ waiting }] = await tx.execute<{ waiting: number }>(
            sql`select count(*)::int as waiting from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`,
          );
          if (waiting === changes.length) {
            return;
          }
          if (tries === 200) {
            throw new Error(`Only ${waiting} changes wait for the lock.`);
          }
          await Bun.sleep(10);
        }
      });
      return Promise.all(running);
    }

    test("two seeds share their concepts and stay acyclic", async () => {
      await race(
        () => seed("Hilbert Space"),
        () => seed("Banach Space"),
      );
      const { nodes, edges } = await getGraphMap(db, LEARNER_ID);
      expect(isAcyclic(edges)).toBe(true);
      expect(nodes.filter((n) => n.isGoal)).toHaveLength(2);
      const all = nodes.map((n) => n.title);
      expect(all.filter((t) => t === "Normed Vector Space")).toHaveLength(1);
      // Which name wins depends on the order of the two seeds.
      expect(all.filter((t) => /^Complete/.test(t))).toHaveLength(1);
      expect(nodes).toHaveLength(12);
    });

    test("the same seed twice makes one concept and one goal", async () => {
      const [a, b] = await race(
        () => seed("Hilbert Space"),
        () => seed("Hilbert Space"),
      );
      expect(a.id).toBe(b.id);
      expect(await listActiveGoals(db, LEARNER_ID)).toHaveLength(1);
      expect(await titles()).toHaveLength(9);
    });

    test("opposite edges cannot both be inserted", async () => {
      const a = await addConcept("A");
      const b = await addConcept("B");
      const results = await race(
        () => insertPrerequisites(db, a.id, [reuse(b.id)]),
        () => insertPrerequisites(db, b.id, [reuse(a.id)]),
      );
      expect(results.flatMap((r) => r.rejected)).toEqual([
        { name: expect.any(String), problem: "cycle" },
      ]);
      expect((await getGraphMap(db, LEARNER_ID)).edges).toHaveLength(1);
    });
  });
});
