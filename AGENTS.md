# Learnography

A single-user app that turns a STEM concept into rigorous 10-minute lessons, LLM-graded exercises and a prerequisite graph. Next.js App Router, React, strict TypeScript, Tailwind 4, managed with Bun.

## Commands

```bash
bun install          # also copies the Typst WASM files into public/typst/
bun dev
bun test
bunx tsc --noEmit
bun run lint
bun run build
bun run llm:check    # one small paid call per model role, needs .env
bun run lessons:check  # paid calls: grades three proofs and writes two lessons
bun run stuck:check    # paid calls: three diagnoses, a detour lesson, and one comparison that must reject a recorded variant. --full adds a re-explanation and a variant. Saves its output even when a check fails
```

Run the tests, types, lint and build before you finish a change. Use Bun for everything: the owner's shell has no `node` on its PATH.

Copy `.env.example` to `.env` and fill it in. With `LLM_MODE=fixture`, the LLM layer needs no keys and no database. The pages still need a database.

The database tests (`tests/*.db.test.ts`) are skipped unless `TEST_DATABASE_URL` points to a Postgres server. They create and drop their own database there. They must never read `DATABASE_URL`, because Bun loads it from `.env` and it can be the real one.

## Rules

- **One LLM entry point.** `runTask` in `src/llm/run.ts` is the only function that calls a model. Models are chosen in `.env`, not in code.
- **Pure domain code.** Files in `src/domain/` do no I/O: no database, network, clock or environment reads. Pass those values in. Everything there has unit tests.
- **Graph rules live in code.** `src/domain/graph.ts` enforces them, never a prompt. See "Knowledge graph".
- **No answer keys on the client.** Never send an answer key or rubric to the browser before the exercise is graded. This includes Server Component props and Server Action results.
- **Mutations** go through Server Actions in `src/server/actions/`.

## Knowledge graph

- Only `src/db/queries/graph.ts` writes concepts and edges. Each write loads the graph and inserts in one transaction that holds the advisory lock. Call the model before the transaction, never inside it.
- Self-edges, duplicates and edges that close a cycle are skipped and logged. The rest of the list is kept.
- A new concept is matched on normalized title and aliases first. One of the two titles must be involved: a shared alias alone does not match, because "scalar product" names both the dot product and the inner product.
- A concept is one atomic topic, about one Wikipedia page, and a named identity or theorem is its own concept. `SCOPE_RULES` in `src/llm/tasks/shared.ts` says this for the prompts. A lesson names other topics instead of teaching them.
- `slug` is the normalized title, so its unique constraint backs up the title match. It is not a URL. Pages use the id.
- `seedGraph` in `src/server/seed.ts` adds the target and two levels, with at most 12 new concepts. `expanded_at` stays null when a concept has no prerequisites yet, and `expandConcept` can add them later.
- Concepts at level `middle` are foundational and never expand.
- Show model text with `RichText`, which renders formulas with the same KaTeX that `validate.ts` checks with.

## Lessons and grading

- `src/server/lessons.ts` plans a concept once, then generates one lesson at a time in `after()`: cards (`cards_ready`), then verified exercises (`ready`). `src/server/exercises.ts` grades. The server actions are thin wrappers around both.
- A concept rewrite marks lessons `pendingRewrite`. If apply is interrupted after the graph is saved, opening the concept page claims those lessons and starts `rewriteLesson`.
- `lessons.generation_started_at` restarts before every model call, also before the second call of `runTask` (`beforeRetry`), and identifies the job. A job that was replaced by a retry cannot save anything or make a second call. After 6 minutes without progress, the next status read sets `failed`.
- After the cards are saved, `correctCards` and `writeVerifiedExercises` run at the same time. Saves wait for each other, so two calls cannot overwrite the job token.
- `writeVerifiedExercises` is the only way to create exercises. It compares each answer key with the verifier's independent solution from `solveExercises`. A mismatch is rewritten once, then dropped. An exercise that is correct but weak is also rewritten once, but never dropped. A lesson without a core exercise fails.
- A card can hold an interactive visual: a fenced `visual` block with one JSON object in the Markdown of its body. `src/llm/tasks/visuals.ts` tells the models the kinds and their fields, which must match what the app renders.
- `verifyCards` fills in a checklist of every term and claim, then reports findings with small find-and-replace edits. Code applies only the findings that must be fixed: a false statement, or a gap that blocks a reader at the concept's level. Optional polish is logged and left. A draft aims for `DRAFT_WORDS` (600) and may reach `MAX_DRAFT_WORDS` (650). The finished lesson stays within `MAX_LESSON_WORDS` (700), except that a false statement is still fixed when nothing shorter works. If the small edits cannot be used, `rewriteSections` rewrites those cards once.
- `learning_sessions.current_step` keeps its meaning when the exercises arrive late. Use `stepAt` and `moveStep` in `src/domain/lesson.ts`, never the raw number.
- Code grades multiple choice, numbers and blank answers. A model only marks rubric items, and `scoreItems` computes the score.
- A blank answer shows no rubric items, and it does not count toward opening the solution.
- A dispute changes a mark only when the second model quotes the answer. Each attempt allows one.
- After a formula, short answer, proof or numeric answer is graded, the learner can reopen it. A reopen inserts a new `attempts` row whose `feedback.revises` names the attempt it replaces. `currentTries` folds those rows into one try, so a reopen is not a second miss. Multiple choice stays as it is.
- Errors that the browser may see are `InputError`s. `explainError` hides the message of any other error, because it can quote an answer key.
- The player keeps drafts in `localStorage`. Everything else is saved on the server after each step.

## Getting unstuck

The learner sees a detour as a "side quest". The code says `detour`.

- `src/domain/stuck.ts` decides between `retry`, `reteach` and `detour` from the attempt history. The diagnosis only supplies the cause. `src/server/stuck.ts` carries the decision out. Quick checks have no stuck flow.
- "I am stuck" is a row in `attempts` without a score. Filter on `score` when you count or average attempts.
- `attempts.diagnosis` is private, because `evidence` can quote the answer key. Only `gap` and `explanation` may reach the browser. `reteach` never gets the solution, because its output is shown before the exercise is solved.
- Every change to attempts and detours runs in `withLearnerLock`. Take it before the graph lock. The browser sends back `progress.seen`, so that a double submit or an old tab changes nothing.
- A detour opens in one transaction with its concept, edge, lesson and session. `prepareDetour` then writes the lesson and the variant and expands the concept, in `after()`. If the graph rules reject the concept, the learner gets a re-explanation.
- A detour lesson ends with a pass on its core exercise, never with "Finish lesson". Leaving or passing an outer detour also ends the ones inside it.
- A variant is an exercise with `variant_of_id`. It is written in advance, so always filter a list with `currentVersions` before you show it. `compareVariant` checks that it has the same idea, the same kinds of step and about the same length of solution, and no new concept. It may see the original and its key. The solver still must not see the variant's key. A mismatch is written again once. If that fails too, the original stays.
- Next.js keeps the pages that the learner left. Call `refresh()` in an action that opens or ends a detour.

## Motivation

- There are no hearts, lockouts or countdown timers. After a broken streak, the text stays neutral.
- The rules are in `src/domain/`: `day.ts`, `streak.ts`, `mastery.ts`, `review.ts` and `continue.ts`. `src/db/queries/motivation.ts` stores the results.
- Use `learningDay` for every "today". The day ends at 3 a.m. in `learners.timezone`, which has no setting in the app yet.
- Give credit inside `withLearnerLock`, in the transaction of the change that earns it. `streak_days` allows one row per day.
- A completed lesson, a completed review and a detour with status `passed` count for the day. A detour that is `already_known` earns nothing.
- `readStreak` replays the saved days and applies freezes to missed ones, so there is no daily job. The next completed session saves the freezes that were used.
- Mastery needs every planned lesson and an average of 0.8 on the last three exercises. Quick checks do not count. An exercise and its variants count as one.
- A concept gets its FSRS card when it is mastered. It is never reviewed twice on one learning day. A review session with fewer than three due cards takes the next ones early.
- "Continue" opens the session with the latest `last_active_at`. Touch it when the learner does something in a session. It skips detours that are over, because "I already know this" leaves their session open.
- A side quest from a practice exercise has no lesson session. After it ends, Continue opens that exercise's current version on the concept page until the exercise is passed.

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
- `streak_days` is append-only. Compute streaks from it, and never store a total.

## LLM layer

- Each task is one file in `src/llm/tasks/`: role, input and output schemas, prompt, and `check` for rules that a schema cannot express. Register it in `tasks/index.ts` and save an output in `src/llm/fixtures/`. Graph tasks have one output per concept name. Lesson tasks share `lessons.json`, which covers Absolute Value, Hilbert Space and the detours to Closed Set and Limit of a Sequence. Other names fail with a list of the saved ones. The saved grader and the saved diagnoses only look for words, so they say nothing about a real model.
- `runTask` validates the schema, every formula (`validate.ts`) and `check`. It retries once with the errors, then throws `LlmOutputError`. A live call that does not answer within `LLM_CALL_TIMEOUT_MS` fails. It logs each live call to `llm_calls`.
- In output schemas, use `.nullable()` instead of optional fields and unions. Providers support those differently.
- Model output is Markdown with `$...$` and `$$...$$` math. Only the learner writes Typst. A field that quotes the learner must be listed in the task's `verbatim`, so that it is not checked as Markdown. Markdown that may quote the learner goes through `protectTypst` in the task's `tidy`, which puts Typst in backticks.
- Code computes scores. `gradeAnswer` only marks rubric items.
- `solveExercises` must not see answer keys. Its input schema rejects them.
- `compareVariant` may see the original exercise and its key, and the variant and its key. It must not be the same call that solves the variant.
- Keep a model and its checker on different providers: `writeExercises` and `solveExercises`, `writeExercises` and `compareVariant`, `gradeAnswer` and `regradeAnswer`. The verifier's default reasoning is `medium` (`REASONING_VERIFIER`).

## Typst input

- `MathInput` takes the learner's text. Formula mode is one line and is wrapped in `$ ... $`. Proof mode is a full Typst document.
- The preview keeps the compiled SVG at its own size, so 18pt text is 18px, the same as the lesson body. Proof pages match the preview box and wrap there. A formula wider than the box scrolls. Do not scale the image down to fit.
- `onSubmit` receives the learner's Typst without the page setup that the preview adds. Submit stays disabled until the current text compiles.
- `compileTypst` in `src/lib/typst-compiler.ts` is the only code that uses the browser compiler. It runs one compile at a time.
- Show the SVG through an `<img>` blob URL. Never inject it as HTML.
- Typst renames symbols between versions. `tests/typst-compile.test.ts` compiles every palette snippet, so add new ones to `MATH_SNIPPETS`.
- The tests use Typst's native compiler, so they do not cover the browser's fonts or SVG output. After you change `typst-compiler.ts`, check the preview in a browser, in the core exercise of a lesson.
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
