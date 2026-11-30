# jobq

A small HTTP job queue backed by Postgres (`database/sql` + `lib/pq`).

- `POST /jobs` enqueues a job, `GET /jobs` lists jobs, `GET /jobs/{id}` reads one.
- Workers claim rows with `FOR UPDATE SKIP LOCKED`, run a handler per `kind`, and either
  complete the job, retry it with exponential backoff, or bury it as `dead`.
- All `/jobs` routes need `Authorization: Bearer <API_KEY>`; `/healthz` is open.

## Layout

- `cmd/jobqd`: process entry point (HTTP server plus worker pool).
- `internal/config`: environment configuration.
- `internal/jobs`: types, validation, the SQL store and the service that owns retry policy.
- `internal/httpapi`: routes, middleware and JSON helpers.
- `internal/worker`: the polling worker pool.
- `migrations`: SQL applied in order.
- `tests`: black-box tests that run the service and API against an in-memory store.

Run the tests with `go test ./...`.

## Configuration

| Variable       | Default   | Meaning                         |
| -------------- | --------- | ------------------------------- |
| `ADDR`         | `:8080`   | HTTP listen address             |
| `DATABASE_URL` | required  | Postgres connection string      |
| `API_KEY`      | required  | Bearer token for `/jobs` routes |
| `QUEUE`        | `default` | Queue the worker pool consumes  |
| `WORKERS`      | `4`       | Concurrent workers              |
