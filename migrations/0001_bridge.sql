CREATE TABLE IF NOT EXISTS bridge_signal (
  seq INTEGER PRIMARY KEY,
  target TEXT NOT NULL CHECK (target IN ('muse','pickle')),
  event_key TEXT NOT NULL UNIQUE,
  delivery_id TEXT NOT NULL UNIQUE,
  revision TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS bridge_target_seq ON bridge_signal(target, seq DESC);
