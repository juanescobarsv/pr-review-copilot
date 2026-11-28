# order-service

A small order service: create orders, price them, list a customer's orders.

## Layout

- `src/orders`: repository, service and HTTP handlers.
- `src/products`: product lookup, search and HTTP handlers.
- `src/pricing.ts`: totals, tax and shipping.
- `src/db.ts`: the database interface (implemented with `pg` in production).

## Conventions

- Handlers validate input and call the service; the service owns business rules.
- Repositories are the only code that talks to the database, always with parameters.

## Product search

`GET /products?q=mug&sort=price&dir=desc&limit=20`

- `q`: case-insensitive name filter (optional).
- `sort`: `name` (default), `price` or `stock`; `dir`: `asc` (default) or `desc`.
- `limit`: 1-100, default 20.
