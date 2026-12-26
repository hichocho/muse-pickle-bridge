CREATE TABLE IF NOT EXISTS bridge_pair (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  repo_id INTEGER NOT NULL,
  issue_number INTEGER NOT NULL,
  muse_id INTEGER NOT NULL,
  pickle_login TEXT NOT NULL
);
