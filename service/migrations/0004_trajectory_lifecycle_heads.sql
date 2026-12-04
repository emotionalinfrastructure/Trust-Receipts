-- Per-DPR lifecycle concurrency head. Every accepted transition advances
-- exactly one version and appends its event in the same D1 batch.
CREATE TABLE IF NOT EXISTS trajectory_lifecycle_heads (
  organization_id TEXT NOT NULL,
  delegation_record_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  state TEXT NOT NULL CHECK (state IN ('pending', 'active', 'suspended', 'revoked', 'expired')),
  last_effective_at TEXT NOT NULL,
  last_event_id TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (organization_id, delegation_record_id),
  FOREIGN KEY (organization_id, delegation_record_id)
    REFERENCES trajectory_dprs (organization_id, record_id)
);

CREATE TRIGGER IF NOT EXISTS trg_trajectory_lifecycle_head_transition
BEFORE UPDATE ON trajectory_lifecycle_heads
WHEN
  NEW.version != OLD.version + 1
  OR NEW.last_effective_at < OLD.last_effective_at
  OR NEW.last_event_id IS NULL
  OR NOT (
    (OLD.state = 'pending' AND NEW.state = 'active')
    OR (OLD.state = 'active' AND NEW.state IN ('suspended', 'revoked', 'expired'))
    OR (OLD.state = 'suspended' AND NEW.state IN ('active', 'revoked', 'expired'))
  )
BEGIN
  SELECT RAISE(ABORT, 'invalid trajectory lifecycle head transition');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_lifecycle_head_no_delete
BEFORE DELETE ON trajectory_lifecycle_heads
BEGIN
  SELECT RAISE(ABORT, 'trajectory lifecycle heads cannot be deleted');
END;
