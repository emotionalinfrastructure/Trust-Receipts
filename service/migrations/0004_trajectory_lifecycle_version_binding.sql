-- Version every lifecycle mutation so permit claim can compare the
-- authorization snapshot against the current delegation chain atomically.
ALTER TABLE trajectory_dprs
  ADD COLUMN lifecycle_version INTEGER NOT NULL DEFAULT 0 CHECK (lifecycle_version >= 0);

ALTER TABLE trajectory_lifecycle_events
  ADD COLUMN state_version INTEGER NOT NULL DEFAULT 0 CHECK (state_version >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS idx_trajectory_lifecycle_state_version
  ON trajectory_lifecycle_events (organization_id, delegation_record_id, state_version)
  WHERE state_version > 0;

CREATE TABLE IF NOT EXISTS trajectory_permit_lifecycle_bindings (
  permit_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  delegation_record_id TEXT NOT NULL,
  lifecycle_version INTEGER NOT NULL CHECK (lifecycle_version >= 0),
  PRIMARY KEY (permit_id, delegation_record_id),
  FOREIGN KEY (permit_id) REFERENCES trajectory_permits (permit_id),
  FOREIGN KEY (organization_id, delegation_record_id)
    REFERENCES trajectory_dprs (organization_id, record_id)
);

CREATE INDEX IF NOT EXISTS idx_trajectory_permit_lifecycle_binding_record
  ON trajectory_permit_lifecycle_bindings (organization_id, delegation_record_id, lifecycle_version);

CREATE TRIGGER IF NOT EXISTS trg_trajectory_permit_lifecycle_bindings_no_update
BEFORE UPDATE ON trajectory_permit_lifecycle_bindings
BEGIN
  SELECT RAISE(ABORT, 'permit lifecycle bindings are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_permit_lifecycle_bindings_no_delete
BEFORE DELETE ON trajectory_permit_lifecycle_bindings
BEGIN
  SELECT RAISE(ABORT, 'permit lifecycle bindings are immutable');
END;
