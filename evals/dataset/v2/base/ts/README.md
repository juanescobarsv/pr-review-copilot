# helpdesk-api

A small helpdesk API: requesters open tickets, agents triage them and leave notes.

## Layout

- `src/tickets`: repository and service (create, view, list, assign, change status).
- `src/notes`: repository and service (public replies and internal notes).
- `src/auth.ts`: actors, roles and ticket visibility rules.
- `src/http.ts`: request and response shapes, `HttpError`.
- `src/db.ts`: the database interface (implemented with `pg` in production).
- `migrations/`: SQL schema.

## Conventions

- Handlers validate input and call the service; the service owns business rules and authorization.
- Repositories are the only code that talks to the database, always with parameters.
- Requesters see only their own tickets and public notes. Agents and admins see everything.
