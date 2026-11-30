CREATE TABLE inbound_messages (
  message_id text PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now()
);
