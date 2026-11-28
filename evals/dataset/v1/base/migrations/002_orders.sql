CREATE TABLE orders (
  id           uuid PRIMARY KEY,
  customer_id  text NOT NULL,
  items        jsonb NOT NULL,
  total_cents  integer NOT NULL,
  created_at   timestamptz NOT NULL
);

CREATE INDEX orders_customer_idx ON orders (customer_id, created_at DESC);
