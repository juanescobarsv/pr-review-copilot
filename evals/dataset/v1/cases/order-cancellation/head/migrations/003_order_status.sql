ALTER TABLE orders ADD COLUMN status text NOT NULL DEFAULT 'placed'
  CHECK (status IN ('placed', 'shipped', 'cancelled'));
ALTER TABLE orders ADD COLUMN cancelled_at timestamptz;
