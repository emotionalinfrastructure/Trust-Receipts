-- Serialize lifecycle transitions through a per-DPR compare-and-swap head.
-- The immutable event log remains authoritative evidence; this row is a
-- concurrency-control projection that must advance with each accepted event.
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
    REFERENCES trajectory_dprs (organization_id, record_id),
  FOREIGN KEY (last_event_id) REFERENCES trajectory_lifecycle_events (event_id)
);

-- Backfill existing DPRs. Their lifecycle begins pending at issuance.
INSERT OR IGNORE INTO trajectory_lifecycle_heads
  (organization_id, delegation_record_id, version, state, last_effective_at, last_event_id, updated_at)
SELECT organization_id, record_id, 0, 'pending', issued_at, NULL, created_at
FROM trajectory_dprs;

-- New DPRs receive a version-zero lifecycle head automatically.
CREATE TRIGGER IF NOT EXISTS trg_trajectory_dpr_create_lifecycle_head
AFTER INSERT ON trajectory_dprs
BEGIN
  INSERT INTO trajectory_lifecycle_heads
    (organization_id, delegation_record_id, version, state, last_effective_at, last_event_id, updated_at)
  VALUES
    (NEW.organization_id, NEW.record_id, 0, 'pending', NEW.issued_at, NULL, NEW.created_at);
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_lifecycle_head_no_delete
BEFORE DELETE ON trajectory_lifecycle_heads
BEGIN
  SELECT RAISE(ABORT, 'trajectory lifecycle heads cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_lifecycle_head_monotonic
BEFORE UPDATE ON trajectory_lifecycle_heads
WHEN
  NEW.organization_id IS NOT OLD.organization_id OR
  NEW.delegation_record_id IS NOT OLD.delegation_record_id OR
  NEW.version <> OLD.version + 1 OR
  NEW.last_event_id IS NULL OR
  NEW.last_effective_at < OLD.last_effective_at
BEGIN
  SELECT RAISE(ABORT, 'invalid trajectory lifecycle head transition');
END;

-- An event can be appended only after its matching head CAS has advanced.
CREATE TRIGGER IF NOT EXISTS trg_trajectory_lifecycle_event_requires_head
BEFORE INSERT ON trajectory_lifecycle_events
WHEN NOT EXISTS (
  SELECT 1 FROM trajectory_lifecycle_heads h
  WHERE h.organization_id = NEW.organization_id
    AND h.delegation_record_id = NEW.delegation_record_id
    AND h.last_event_id = NEW.event_id
    AND h.last_effective_at = NEW.effective_at
)
BEGIN
  SELECT RAISE(ABORT, 'lifecycle event requires a matching compare-and-swap head update');
END;
