# Circulation Desk API

[![CI](https://github.com/AnielaRG/circulation-desk-api/actions/workflows/ci.yml/badge.svg)](https://github.com/AnielaRG/circulation-desk-api/actions/workflows/ci.yml)

Backend for **Circulation Desk**, a small library circulation system: books, members and loans.

Built with **NestJS 12**, **PostgreSQL 18** and **TypeORM**, tested with **Vitest** (unit and e2e) and checked in **GitHub Actions**.

## Features

- Books: create (with its first copy), search, sort and list with pagination, get (the list and `GET /books/:id` show `availableCopies`, `totalCopies`, `overdueCopies` and `nextDueAt`), update, delete (with its copies; blocked when the book has loan history)
  - `GET /books?search=&sort=&order=&page=&limit=`
  - `search` follows the rules of the member search: optional, trimmed, 1 to 100 characters, an empty, blank, too long or repeated `search` gives 400; every word must be in the title or the author, in any order; case and accents are ignored; `%`, `_` and `\` are plain characters. The ISBN is not searched.
  - `sort` is `title` (default), `author` or `publishedYear`; `order` is `asc` (default) or `desc`; any other value, and unknown parameters, give 400
  - ties are ordered by title ascending, then by id; books without a `publishedYear` come last in both directions
- Copies: add a copy to a book, list a book's copies with the active loan of each and its `status` (`current` or `overdue`) (paginated)
- Members: create, get (each member has a library card number), search by name (paginated)
  - `GET /members?search=&page=&limit=` returns `{ id, name, cardNumber }` per member, never the email address, ordered by name and then card number
  - `search` is optional, trimmed, 1 to 100 characters; an empty, blank, too long or repeated `search`, and unknown parameters, give 400
  - the text is split on whitespace and every word must be in the name, in any order; case and accents are ignored (`lukasz` finds `Łukasz`)
  - `%`, `_`, `\` and other special characters are plain characters, not wildcards
  - the list is open until librarians sign in (T-036); so is `GET /members/:id`, which returns the email address, so the API must not be reachable from the internet before T-036
- Loans: borrow and return a book
  - a book is a title with one or more copies; a member borrows a book and the API picks a free copy
  - a copy can be on loan to only one member at a time
  - a member cannot hold two copies of the same book
  - a member can have at most 3 active loans
  - a member with an overdue loan cannot borrow until it is returned (`409`, "Member has an overdue loan")
  - the due date is 14 days after the loan
- Loan lists:
  - a member's loans, paginated, newest first, filterable by status (current, overdue, returned)
  - all overdue loans with book and member, longest overdue first, paginated
- Pagination: `page` goes up to 1,000,000 and a larger one gives 400.
- Input validation with `class-validator` (400), clear 404 and 409 errors; each has a stable `errorCode` and `details`, see [error codes](docs/errors.md)
- OpenAPI docs at `/docs`

## Design decisions

- **Borrowing runs in a transaction with row locks** (`SELECT … FOR UPDATE` on the book and the member), so two parallel requests cannot both pass the checks or pick the same copy. The lock on the book is what serialises the choice of a free copy, so anything that removes a copy or takes it out of use must lock the book row first. The overdue rule has no database constraint behind it, because it depends on the current time, so anything that creates a loan must go through this transaction.
- **Two partial unique indexes** guarantee in the database that a copy has at most one active loan (`loans (copy_id) WHERE returned_at IS NULL`) and that a member holds at most one copy of a book (`loans (member_id, book_id) WHERE returned_at IS NULL`). The service maps a violation to 409 by the name of the violated constraint.
- **A copy has an inventory number** (`C-000042`) given by the database from a sequence. Parallel adds get different numbers, and a rolled-back insert leaves a gap, because a sequence does not give numbers back. A loan's copy must belong to the loan's book (a composite foreign key).
- **A member has a library card number** (`M-000042`) given by the database from a sequence, unique and never changed. It tells two members apart without showing the email address. Numbers are given in order, so they can be guessed: a card number is a label, never proof of who someone is. `POST /members` maps a conflict by the name of the constraint, so only a duplicate email is a 409. See [ADR 0002](docs/adr/0002-library-card-number.md).
- **Business rules are pure functions** (`loan-rules.ts`), so they are unit tested without a database.
- **Loan status is computed, not stored.** It comes from `due_at` and `returned_at`. The SQL filter (`statusFilter` in `loans.service.ts`) and the pure `getLoanStatus` in `loan-rules.ts` use the same rule, so a list never disagrees with the status it shows. Borrowing uses the same filter to refuse a member with an overdue loan.
- **Overdue counts use the same pure rule as the loan lists.** `overdueCopies` and `nextDueAt` on a book come from `summarizeActiveLoans` in `loan-rules.ts`, which calls `isOverdue`; SQL only collects the due dates of the active loans, in the same grouped query as the copy counts. `nextDueAt` is a due date, not a promise that the copy comes back that day: the copy may be returned earlier or later, and a loan that passes its date becomes overdue.
- **Availability is computed, not stored.** A copy is free when it has no active loan, and an overdue loan is still active. One SQL condition (`freeCopyCondition` in `copies/free-copy.ts`) is used by the book counts and by the choice of a copy when borrowing, so both follow the same rule. The counts are read without a lock, so they can be out of date by the time someone borrows; borrowing checks again under the lock and decides. The list counts the copies of its page in one grouped query. A free copy does not mean every member can borrow it: a member who already has the book, has reached the loan limit, or has an overdue loan, is still refused. `GET /books/:id/copies` finds the active loan with its own join, because it returns the loan; an e2e test keeps the two in step.
- **Time comes from an injected `Clock`**, so e2e tests can replace it and set the current time.
- **Migrations are written in SQL** and run on application start.
- Locks are always taken in the same order, book first and then member, to avoid deadlocks.

Choices with a real alternative are recorded in [`docs/adr/`](docs/adr/).

## Running locally

### Prerequisites

- Node.js 22
- Docker Desktop (running)
- PostgreSQL with the `unaccent` extension (contrib; included in the Docker image). A migration runs `CREATE EXTENSION IF NOT EXISTS unaccent`, so the database user needs the right to create it (the database owner is enough, because the extension is trusted). On a managed database, check that it is allowed.

### First-time setup

- Copy .env.example to .env

  ```bash
  cp .env.example .env
  ```

- Start database

```bash
# PostgreSQL with circulation_desk and circulation_desk_test databases
docker compose up -d

# status "running"
docker compose ps
```

Now PostgreSQL 18 is listening on port 5432 with 2 databases:

- circulation_desk for development
- circulation_desk_test for tests

### Useful commands

```bash
# container state, status
docker compose ps

# database current logs
docker compose logs -f db

# stop the database
docker compose stop

# start a stopped container
docker compose start

# remove the containers (database data stays)
docker compose down

# remove the containers AND the database data (volume)
docker compose down -v

# open a psql console
docker compose exec db psql -U postgres -d circulation_desk
```

### Compile and run the project

```bash
# install dependencies
npm install

# watch mode
npm run start:dev
```

Swagger is available at `http://localhost:3000/docs` after the app starts.

### Tests

```bash
# unit tests
npm test
```

The e2e tests need a running database:

```bash
docker compose up -d
```

The e2e tests use the `circulation_desk_test` database. To use a different one, set the `TEST_DATABASE_URL` environment variable.
Test files run one after another, and the database is cleared before every test.

```bash
# e2e tests against circulation_desk_test
npm run test:e2e
```

### Troubleshooting

- docker/init-test-db.sql runs only when the volume is empty. After editing it, recreate the volume **(this deletes all database data)**:

```bash
docker compose down -v
```

- If port 5432 is already in use (e.g. by local Postgres), stop local Postgres or change port mapping in docker-compose.yml (left side of '5432:5432', port inside the container stays) and port value in DATABASE_URL .env / .env.example.

- After running `npm install`, npm v10 may fail with `Cannot read properties of null (reading 'edgesOut')`. Use `npm install --legacy-peer-deps` instead.

### Editor setup (VS Code)

The repo includes shared workspace settings in `.vscode/settings.json`:

- `editor.formatOnSave` – files are formatted on every save
- `editor.defaultFormatter` – formatting uses Prettier with the rules from `.prettierrc`

Install the [Prettier extension](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode) (`esbenp.prettier-vscode`) so this works. Without VS Code, run Prettier from the command line:

```bash
npm run format
```

### Linting

The project uses [oxlint](https://oxc.rs/docs/guide/usage/linter) with type-aware rules (configured in `.oxlintrc.json`). To check the code in `src/` and `test/`:

```bash
npm run lint
```

The command only reports problems and does not change any files. Rules changed from the defaults:

- `typescript/no-floating-promises` – **error**: every promise must be awaited, returned or handled (e.g. with `.catch()`)
- `typescript/no-explicit-any` – **error**: `any` is not allowed; use a real type, or `unknown` when the type is not known

## Working with AI

Assistant rules and agent definitions live in `CLAUDE.md` and `.claude/agents/`.
Code is written by an `implementer` agent and reviewed by a read-only `reviewer`
before the maintainer reviews it last and commits. Changes to the database
schema and the HTTP contract are decided by the maintainer, not by an agent.

Review agents hold read-only tool access, enforced in their definitions rather
than requested in prose. A `PreToolUse` hook (`.claude/hooks/block-actions.mjs`)
stops agents from committing, pushing, changing files through the shell or
deleting the database volumes, and asks before edits to migrations, entity files
and dependencies. A second hook records every tool call in a local, uncommitted
audit log. Both are tested by `npm test`.

## Next steps

Planned work for the API and the web app is tracked in one place: the
[roadmap](https://github.com/AnielaRG/circulation-desk/blob/main/docs/roadmap.md)
in the `circulation-desk` repository. API tasks are marked `repo: api`.
