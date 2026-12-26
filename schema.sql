CREATE TABLE IF NOT EXISTS bridge_signal (
  seq INTEGER PRIMARY KEY,
  target TEXT NOT NULL CHECK (target IN ('muse','pickle')),
  event_key TEXT NOT NULL UNIQUE,
  delivery_id TEXT NOT NULL UNIQUE,
  revision TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS bridge_target_seq ON bridge_signal(target, seq DESC);
CREATE TABLE IF NOT EXISTS bridge_pair (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  repo_id INTEGER NOT NULL,
  issue_number INTEGER NOT NULL,
  muse_id INTEGER NOT NULL,
  pickle_login TEXT NOT NULL
);
