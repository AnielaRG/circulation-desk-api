# 3. Accounts, roles and permissions

- Status: accepted
- Date: 2026-12-27
- Task: T-080

## Context

Every route is open today, including the one that returns a member's email
address, so the API must not be reachable from the internet. Two kinds of client
need access: the web app, where people sign in, and programs such as the MCP
server, which act for a person without a browser.

Members already exist as library records. Not every member needs to sign in, and
a librarian does not have to be a member.

## Decision

### Accounts and roles

- An account is a row in its own table, with a name, an email, a password hash, a
  role, an optional link to a member and a flag that disables it.
- The name says who did something, so the email address never has to be shown for
  that.
- There are two roles, `librarian` and `member`. Reading the catalogue needs no
  account.
- An account with the role `member` must be linked to a member.
- The email of an account is for signing in and the email of a member is for
  contact. They may differ, and changing one does not change the other.
- The password hash may be empty, so an account can later sign in only through
  another provider (OpenID Connect).
- There is no public registration. The first accounts come from the seed.

### Signing in

- People sign in with an email and a password, hashed with scrypt.
- An unknown email and a wrong password get the same answer after the same work.
- Attempts to sign in are limited, because every check of a password is slow and
  takes about 128 MiB of memory.
- The API returns a JWT access token that is valid for 15 minutes, and a refresh
  token that is valid for 7 days and is replaced each time it is used. The
  database stores only the hash of a refresh token.
- A sign-in lasts at most 30 days, however often it is refreshed.
- The access token names the account and nothing else. The API reads the account
  on every request, so a changed role or a disabled account counts at once.
- The web app keeps both tokens in `httpOnly` cookies, out of reach of JavaScript
  in the browser.

### Programs

- A program uses an API token that belongs to an account. It is shown once, stored
  as a hash, and can be revoked or expire.
- A token has scopes, `read` and `lend`. It can do only what both its scopes and
  the role of its account allow, so there is no separate role for programs.
- An API token cannot create or revoke API tokens. That needs a person who signed
  in.
- A loan will record the account that registered it and, for a program, the token,
  and the same for its return (T-097). Both come from the credential, never from
  the request.

### Routes

| Route                    | Who may call it | Scope for a token |
| ------------------------ | --------------- | ----------------- |
| `GET /books`             | everyone        | none              |
| `GET /books/:id`         | everyone        | none              |
| `POST /books`            | librarian       | not available     |
| `PATCH /books/:id`       | librarian       | not available     |
| `DELETE /books/:id`      | librarian       | not available     |
| `GET /books/:id/copies`  | librarian       | `read`            |
| `POST /books/:id/copies` | librarian       | not available     |
| `GET /members`           | librarian       | `read`            |
| `GET /members/:id`       | librarian       | `read`            |
| `POST /members`          | librarian       | not available     |
| `GET /members/:id/loans` | librarian       | `read`            |
| `GET /loans/overdue`     | librarian       | `read`            |
| `GET /loans/:id`         | librarian       | `read`            |
| `POST /loans`            | librarian       | `lend`            |
| `POST /loans/:id/return` | librarian       | `lend`            |

A member reads their own loans through a new route (T-037), which takes the member
from the account and never from the request. A route that declares no rule is
refused.

### Packages

- `@nestjs/authentication` and `@nestjs/authorization` do the work above: password
  hashing, tokens, rotation and rules on routes.
- `@nestjs/throttler` limits sign-in attempts.
- All three are pinned to an exact version in `package.json` and updated on purpose,
  after reading the changelog.

## Consequences

- Every authenticated request reads the account from the database. It is one lookup
  by primary key, and in return a disabled account or a changed role never waits for
  a token to expire.
- Signing out ends the refresh token, but an access token that was copied before
  that still works until it expires, for up to 15 minutes. That is why it is short.
- A refresh token that is used twice counts as stolen and ends the sign-in, also
  when one browser sends two refreshes at the same time. The web app must refresh
  once for all parallel requests (T-078).
- The refresh tokens need a table, because the package keeps them in memory by
  default.
- An API token with `read` can fetch a member's email address from
  `GET /members/:id`. The MCP server still has to keep it from the model.
- A forgotten password cannot be reset until the API can send email.
- An account or a token that appears in the history of a loan is disabled or
  revoked, not deleted.
- The authentication packages reached version 1.0 in December 2026. They are new, so
  the code that uses them stays in one module and the e2e tests check behaviour,
  not the package.

## Alternatives not taken

- **Server sessions instead of JWT.** Simpler for one web app and revoked at once,
  but every other client would need a second way to prove who it is.
- **The role inside the access token.** Saves a lookup on every request, but a
  disabled account or a changed role would count only after up to 15 minutes.
- **Argon2id for passwords.** Often recommended first, but it adds a dependency with
  native code, while scrypt comes with Node.js and the authentication package.
- **A role for the MCP server.** One more role to keep in step with the others, and
  its actions could not be tied to a person's account.
- **Password columns on `members`.** One table fewer, but every librarian would have
  to be a member, and a member without an account would have empty columns.
