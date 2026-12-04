-- Immutable evidence that a principal confirmation was consumed to issue
-- one authorization decision and one execution permit.
CREATE TABLE IF NOT EXISTS trajectory_confirmation_consumption_events (
  event_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  confirmation_event_id TEXT NOT NULL UNIQUE,
  decision_id TEXT NOT NULL UNIQUE,
  permit_id TEXT NOT NULL UNIQUE,
  consumed_at TEXT NOT NULL,
  event_json TEXT NOT NULL,
  FOREIGN KEY (confirmation_event_id)
    REFERENCES trajectory_human_confirmation_events (event_id),
  FOREIGN KEY (decision_id)
    REFERENCES trajectory_authorization_decisions (decision_id),
  FOREIGN KEY (permit_id)
    REFERENCES trajectory_permits (permit_id)
);

CREATE INDEX IF NOT EXISTS idx_trajectory_confirmation_consumption_org
  ON trajectory_confirmation_consumption_events (organization_id, consumed_at);

CREATE TRIGGER IF NOT EXISTS trg_trajectory_confirmation_consumption_no_update
BEFORE UPDATE ON trajectory_confirmation_consumption_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory confirmation consumption events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_confirmation_consumption_no_delete
BEFORE DELETE ON trajectory_confirmation_consumption_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory confirmation consumption events are append-only');
END;
