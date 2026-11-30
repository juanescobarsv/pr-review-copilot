ALTER TABLE tickets ADD COLUMN tags text[] NOT NULL DEFAULT '{}';

CREATE INDEX tickets_tags_idx ON tickets USING gin (tags);
