-- Stock is now decremented on checkout; it must never go below zero.
UPDATE products SET stock = 0 WHERE stock < 0;
ALTER TABLE products ADD CONSTRAINT products_stock_non_negative CHECK (stock >= 0);
