CREATE TABLE coupons (
  code             text PRIMARY KEY,
  percent_off      integer NOT NULL CHECK (percent_off BETWEEN 1 AND 100),
  max_redemptions  integer NOT NULL,
  redemptions      integer NOT NULL DEFAULT 0,
  expires_at       timestamptz NOT NULL
);

CREATE TABLE coupon_redemptions (
  code         text NOT NULL REFERENCES coupons (code),
  customer_id  text NOT NULL,
  redeemed_at  timestamptz NOT NULL
);
