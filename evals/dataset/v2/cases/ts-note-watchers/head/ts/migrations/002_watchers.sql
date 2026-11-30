CREATE TABLE users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE
);

CREATE TABLE ticket_watchers (
  ticket_id uuid NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (ticket_id, user_id)
);
