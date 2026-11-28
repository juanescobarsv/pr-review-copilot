CREATE TABLE refunds (
  id            uuid PRIMARY KEY,
  order_id      uuid NOT NULL REFERENCES orders (id),
  amount_cents  integer NOT NULL CHECK (amount_cents > 0),
  reason        text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'issued', 'failed')),
  created_at    timestamptz NOT NULL
);
CREATE INDEX refunds_order_idx ON refunds (order_id);
