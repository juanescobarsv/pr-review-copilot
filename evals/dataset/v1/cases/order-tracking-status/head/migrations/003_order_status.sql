ALTER TABLE orders ADD COLUMN status text NOT NULL DEFAULT 'placed'
  CHECK (status IN ('placed', 'packed', 'shipped', 'delivered', 'returned'));
