CREATE TABLE webhook_subscriptions (
  id          text PRIMARY KEY,
  url         text NOT NULL CHECK (url LIKE 'https://%'),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
