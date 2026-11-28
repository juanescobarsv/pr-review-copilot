# order-service

A small order service: create orders, price them, list a customer's orders.

## Layout

- `src/orders`: repository, service and HTTP handlers.
- `src/products`: product lookup and stock.
- `src/pricing.ts`: totals, tax and shipping.
- `src/db.ts`: the database interface (implemented with `pg` in production).

## Conventions

- Handlers validate input and call the service; the service owns business rules.
- Repositories are the only code that talks to the database, always with parameters.

## Stock

Placing an order takes the ordered units out of `products.stock`. Stock can never go below zero
(constraint added in migration 003).
