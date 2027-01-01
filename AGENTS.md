# Learnography

A single-user app that turns a STEM concept into rigorous 10-minute lessons, LLM-graded exercises and a prerequisite graph. Next.js App Router, React, strict TypeScript, Tailwind 4, managed with Bun.

The Typst answer input, the database schema, the LLM layer, seeding and the knowledge graph exist so far. Rules marked "planned" apply when that part is built.

## Commands

```bash
bun install          # also copies the Typst WASM files into public/typst/
bun dev
bun test
bunx tsc --noEmit
bun run lint
bun run build
bun run llm:check    # one small paid call per model role, needs .env
```

Run the tests, types, lint and build before you finish a change. Use Bun for everything: the owner's shell has no `node` on its PATH.

Copy `.env.example` to `.env` and fill it in. With `LLM_MODE=fixture`, the LLM layer needs no keys and no database. The pages still need a database.

The database tests (`tests/*.db.test.ts`) are skipped unless `TEST_DATABASE_URL` points to a Postgres server. They create and drop their own database there. They must never read `DATABASE_URL`, because Bun loads it from `.env` and it can be the real one.

## Rules

- **One LLM entry point.** `runTask` in `src/llm/run.ts` is the only function that calls a model. Models are chosen in `.env`, not in code.
- **Pure domain code.** Files in `src/domain/` do no I/O: no database, network, clock or environment reads. Pass those values in. Everything there has unit tests.
- **Graph rules live in code.** `src/domain/graph.ts` enforces them, never a prompt. See "Knowledge graph".
- **No answer keys on the client (planned).** Never send an answer key or rubric to the browser before the exercise is graded. This includes Server Component props and Server Action results.
- **Mutations** go through Server Actions in `src/server/actions/`.

## Knowledge graph

- Only `src/db/queries/graph.ts` writes concepts and edges. Each write loads the graph and inserts in one transaction that holds the advisory lock. Call the model before the transaction, never inside it.
- Self-edges, duplicates and edges that close a cycle are skipped and logged. The rest of the list is kept.
- A new concept is matched on normalized title and aliases first. One of the two titles must be involved: a shared alias alone does not match, because "scalar product" names both the dot product and the inner product.
- `slug` is the normalized title, so its unique constraint backs up the title match. It is not a URL. Pages use the id.
- `seedGraph` in `src/server/seed.ts` adds the target and two levels, with at most 12 new concepts. `expanded_at` stays null when a concept has no prerequisites yet, and `expandConcept` can add them later.
- Concepts at level `middle` are foundational and never expand.
- Show model text with `RichText`, which renders formulas with the same KaTeX that `validate.ts` checks with.

## Database

- `src/db/schema.ts` is the source of truth. Every table ends with `.enableRLS()` and has no policies, which closes Supabase's public Data API. The server connects through `DATABASE_URL`, as the table owner. Get the connection from `getDb()`.
- To change the schema, edit it and run `bun run db:generate --name <change>`. Review the SQL. For data, add `--custom` to get an empty migration. Never edit a migration that was pushed.
- The Supabase CLI applies the migrations. It is pinned to 3.8.0 and targets the **local** database unless you pass `--remote`:

```bash
bunx supabase link --project-ref <ref>     # once per checkout
bunx supabase db push --remote --dry-run
bunx supabase db push --remote
```

- Migrations must have different timestamps, because Supabase uses them as versions. Generate them at least a second apart.
- `exercises.answer_key` and `exercises.rubric` are private. Name the columns when you select exercises for the browser.
- `xp_events` and `streak_days` are append-only. Compute totals and streaks from them.

## LLM layer

- Each task is one file in `src/llm/tasks/`: role, input and output schemas, prompt, and `check` for rules that a schema cannot express. Register it in `tasks/index.ts` and save an output in `src/llm/fixtures/`. `resolveSeed` and `expandGraph` have one output per concept name, and other names fail with a list of the saved ones.
- `runTask` validates the schema, every formula (`validate.ts`) and `check`. It retries once with the errors, then throws `LlmOutputError`. It logs each live call to `llm_calls`.
- In output schemas, use `.nullable()` instead of optional fields and unions. Providers support those differently.
- Model output is Markdown with `$...$` and `$$...$$` math. Only the learner writes Typst.
- Code computes scores. `gradeAnswer` only marks rubric items.
- `verifyLesson` must not see answer keys. Its input schema rejects them.

## Typst input

- `MathInput` takes the learner's text. Formula mode is one line and is wrapped in `$ ... $`. Proof mode is a full Typst document.
- `onSubmit` receives the learner's Typst without the page setup that the preview adds. Submit stays disabled until the current text compiles.
- `compileTypst` in `src/lib/typst-compiler.ts` is the only code that uses the browser compiler. It runs one compile at a time.
- Show the SVG through an `<img>` blob URL. Never inject it as HTML.
- Typst renames symbols between versions. `tests/typst-compile.test.ts` compiles every palette snippet, so add new ones to `MATH_SNIPPETS`.
- The tests use Typst's native compiler, so they do not cover the browser's fonts or SVG output. After you change `typst-compiler.ts`, check the preview in a browser at `/typst`, a temporary page.
- Keep all `@myriaddreamin/*` packages on the same exact version.
- The WASM files come from `public/typst/`, which Git ignores. Fonts come from the library's default CDN, so the preview needs a network connection.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
