# 2. Members are told apart by a library card number

- Status: accepted
- Date: 2026-12-26
- Task: T-070

## Context

Members can be searched by name, and two members can have the same name. The
result has to let a librarian, or an AI agent acting for one, pick the right
person.

Today only the email address is both unique and readable. It is personal data,
the route is open until librarians sign in (T-036), and the MCP server must keep
email addresses out of the model's context.

## Decision

Every member has a library card number, such as `M-000042`.

- The database gives it from its own sequence, like the inventory number of a
  copy. It is unique and never changes.
- Member search returns the id, the name and the card number, and never the
  email address.
- The number identifies a member to people. Routes still use the id.

## Consequences

- When a name matches several members, a client can ask which card number is
  meant instead of guessing.
- The migration gives a number to every existing member.
- Numbers are given in order, so they can be guessed. A card number is a label
  and must never be accepted as proof of who someone is.
- `POST /members` can now break two unique constraints, so a conflict is mapped by
  the name of the constraint.

## Alternatives not taken

- **The full email address.** No change to the schema, but it exposes personal
  data to anyone who can call the route, and to the model.
- **A masked email address.** Nothing new to store, but two addresses can look the
  same once masked, and part of the address is still shown.
