# 1. Members borrow copies, not titles

- Status: accepted
- Date: 2026-12-26
- Task: T-021

## Context

Today a row in `books` is both the title and the thing a member borrows. A
library owns several copies of the same title, and the unique `isbn` leaves no
way to record a second one.

Availability and, later, reservations depend on how copies are modelled, so the
choice is made before either is built.

## Decision

A book is a title. Each physical copy is a row in a new `copies` table, and a
loan is for one copy.

- A copy has its own id, its book and a unique inventory number given by the API.
- A loan stores `copy_id` and keeps `book_id`. A composite foreign key makes sure
  the copy belongs to that book.
- Borrowing still takes a book and a member. The API picks a free copy.
- A member cannot hold two copies of the same book at the same time.
- A new book starts with one copy. More are added separately.
- Availability is two numbers: free copies and all copies.
- A reservation will attach to the book, because a member waits for a title and
  not for a particular copy.

## Consequences

- The database still guards against lending the same thing twice: the partial
  unique index on active loans moves from the book to the copy.
- A second partial unique index, on book and member, stops one member from
  holding two copies of a book. It is the reason `book_id` stays in `loans`.
- Borrowing locks the book first and then the member, as before. The lock on the
  book also keeps two requests from picking the same free copy.
- The migration gives every existing book one copy and points its loans at it.
- `POST /loans` keeps its request body, so the MCP server and the web app can
  borrow without knowing about copies. Loans in responses also name the copy.

## Alternatives not taken

- **A number of copies on the book.** One column instead of a table, but the
  library could not tell which copy a member has, and only application code
  would stop it from lending more copies than it owns.
- **A book as a single borrowable item.** No change to the schema, but a second
  copy of a title could not exist.

## Not decided here

Withdrawing a lost or damaged copy is left for later.
