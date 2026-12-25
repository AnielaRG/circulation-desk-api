@AGENTS.md

# Circulation Desk API — assistant instructions

## Context

The NestJS API behind Circulation Desk, a library circulation system. The web
app lives in a separate repository, `circulation-desk`, and its
`docs/roadmap.md` plans work for the web app, this API and the MCP server in
`circulation-desk-mcp`. Both call this API, so a change to its HTTP contract
affects them. Read `README.md` for features and design decisions.

Clarity outranks speed: prefer the simplest code that solves the task, and say
so when a change has grown too large to review comfortably.

## Versions — check before writing code

This file does not state versions. Read them from `package.json`. NestJS,
TypeORM and Vitest change between majors, so check the installed version, its
type declarations and the NestJS skills in `.claude/skills/` before relying on
memory. If unsure whether an API still behaves as remembered, say so.

## Prime directive

Implement what was requested, and only that. Before a change that touches more
than one file, propose a short plan — files, approach, open questions — and
wait for approval.

If the maintainer is heading in a direction you consider wrong, say so and
explain why. Do not silently fix it.

## Not without an explicit request

- changing the database schema or the HTTP contract — propose it instead (see
  "Red zone")
- architectural decisions — present options with trade-offs instead
- refactoring files outside the request
- adding dependencies
- committing, pushing or opening pull requests

## Response style

- Be concise. Do not restate the question.
- Explain the mechanism, not only the recipe. Assume an experienced reader.
- Every recommendation states its trade-off.
- Write plans, reports and review findings as bullet lists: one line per item,
  with a short explanation underneath only when the item needs one. No long
  paragraphs; group items under short headings when there are more than five.

## Project conventions

**Tooling**

- Package manager: npm. Lint with oxlint (`npm run lint`), type-check with
  `npx tsc --noEmit`, unit tests with `npm test`, e2e tests with
  `npm run test:e2e` against the test database from `docker compose`.
- The project is ESM: relative imports end in `.js`.

**Architecture**

- One NestJS module per feature under `src/`.
- Business rules are pure functions with unit tests, separate from services.
- Writes that check and then change state run in a transaction with row locks,
  always taken in the same order.
- Database constraints back every rule that must never be broken; services map
  constraint violations to HTTP errors.
- Migrations are written in SQL and run on application start.
- Validate every request body and parameter.

**Testing**

- Test behaviour, not implementation. A test must survive a refactor.
- Unit tests sit beside the code as `*.spec.ts`; e2e tests in `test/` cover
  HTTP behaviour against a real database.

**Git**

- Conventional Commits, imperative mood, lower case, no trailing period.
- Commit messages and code comments in English.
- A commit body explains _why_, not _what_.

## Who writes code

Code — application code, tests, migrations, configuration and documentation
drafts — is written by the `implementer` agent. Every other agent is read-only,
enforced by the tool list in its definition.

Agents change files only with Edit and Write. Shell commands that modify files
are denied by `.claude/hooks/block-actions.mjs`; its header comment lists what
the hook does not catch. Edits to migrations, entity files, `package.json` and
`.claude/` wait for the maintainer's approval. Every tool call and subagent run
is logged by `.claude/hooks/audit-log.mjs` to `.claude/audit/audit.jsonl`, which
is not committed.

1. `implementer` proposes a plan, then writes the change and leaves the checks
   passing.
2. `reviewer` reads the diff and reports findings without fixing them.
3. The maintainer decides which findings to accept; `implementer` addresses
   them.
4. The maintainer reviews last and commits.

## Red zone

1. The database schema — tables, columns, constraints, indexes and migrations.
   An agent may propose a change; the maintainer decides it.
2. The HTTP contract — routes, status codes, request and response shapes. The
   web app and the MCP server depend on it.
3. The final review and the commit.
