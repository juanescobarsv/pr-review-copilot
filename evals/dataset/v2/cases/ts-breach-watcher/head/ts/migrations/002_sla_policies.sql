CREATE TABLE sla_policies (
  priority text PRIMARY KEY CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  resolve_within_minutes integer NOT NULL CHECK (resolve_within_minutes > 0)
);

INSERT INTO sla_policies (priority, resolve_within_minutes) VALUES
  ('urgent', 240),
  ('high', 1440),
  ('normal', 4320),
  ('low', 10080);
