-- The bootstrap credential is a one-time enrollment control, not a
-- permanent administrator backdoor. A singleton row records successful use.
CREATE TABLE IF NOT EXISTS bootstrap_state (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  used_at TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  api_key_prefix TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS trg_bootstrap_state_no_update
BEFORE UPDATE ON bootstrap_state
BEGIN
  SELECT RAISE(ABORT, 'bootstrap state is immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_bootstrap_state_no_delete
BEFORE DELETE ON bootstrap_state
BEGIN
  SELECT RAISE(ABORT, 'bootstrap state is immutable');
END;
