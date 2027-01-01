# Learnography

A single-user app that turns a STEM concept into rigorous 10-minute lessons, LLM-graded exercises and a prerequisite graph. Next.js App Router, React, strict TypeScript, Tailwind 4, managed with Bun.

The Typst answer input, the database schema and the LLM layer exist so far. Rules marked "planned" apply when that part is built.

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

Copy `.env.example` to `.env` and fill it in. With `LLM_MODE=fixture`, the LLM layer needs no keys and no database.

## Rules

- **One LLM entry point.** `runTask` in `src/llm/run.ts` is the only function that calls a model. Models are chosen in `.env`, not in code.
- **Pure domain code (planned).** Files in `src/domain/` do no I/O: no database, network, clock or environment reads. Pass those values in. Everything there has unit tests.
- **Graph rules live in code (planned).** `src/domain/graph.ts` enforces them, never a prompt. Reject self-edges, duplicates and any edge that creates a cycle. Match a new concept on normalized title and aliases before creating it. Insert in one transaction that holds `pg_advisory_xact_lock`.
- **No answer keys on the client (planned).** Never send an answer key or rubric to the browser before the exercise is graded. This includes Server Component props and Server Action results.
- **Mutations (planned)** go through Server Actions in `src/server/actions/`.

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

- Each task is one file in `src/llm/tasks/`: role, input and output schemas, prompt, and `check` for rules that a schema cannot express. Register it in `tasks/index.ts` and save an output in `src/llm/fixtures/`.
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
- The tests use Typst's native compiler, so they do not cover the browser's fonts or SVG output. After you change `typst-compiler.ts`, check the preview in a browser.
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
