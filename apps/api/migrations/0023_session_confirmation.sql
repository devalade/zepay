-- A signed-in browser proves it can read the seller's email again before it moves
-- live money or changes live provider keys. One code at a time for each session.
ALTER TABLE sessions ADD COLUMN code_hash TEXT;

ALTER TABLE sessions ADD COLUMN code_expires_at TEXT;

ALTER TABLE sessions ADD COLUMN code_tries INTEGER NOT NULL DEFAULT 0;

ALTER TABLE sessions ADD COLUMN confirmed_until TEXT;
