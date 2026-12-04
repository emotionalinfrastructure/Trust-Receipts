-- Materialized lifecycle head supports compare-and-swap event transitions.
-- DPRs created before this migration are initialized as pending; all new DPR
-- submissions create their head in the same D1 batch as the DPR.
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

INSERT INTO trajectory_lifecycle_heads (
  organization_id, delegation_record_id, version, state, last_effective_at, last_event_id, updated_at
)
SELECT
  d.organization_id,
  d.record_id,
  (SELECT COUNT(*) FROM trajectory_lifecycle_events e
   WHERE e.organization_id = d.organization_id
     AND e.delegation_record_id = d.record_id
     AND julianday(e.effective_at) <= julianday('now')),
  CASE
    WHEN EXISTS (
      SELECT 1 FROM trajectory_lifecycle_events e
      WHERE e.organization_id = d.organization_id
        AND e.delegation_record_id = d.record_id
        AND e.event_type = 'REVOKED'
        AND julianday(e.effective_at) <= julianday('now')
    ) THEN 'revoked'
    WHEN EXISTS (
      SELECT 1 FROM trajectory_lifecycle_events e
      WHERE e.organization_id = d.organization_id
        AND e.delegation_record_id = d.record_id
        AND e.event_type = 'EXPIRY_OBSERVED'
        AND julianday(e.effective_at) <= julianday('now')
    ) THEN 'expired'
    ELSE COALESCE((
      SELECT CASE e.event_type
        WHEN 'ACTIVATED' THEN 'active'
        WHEN 'SUSPENDED' THEN 'suspended'
        WHEN 'SUSPENSION_LIFTED' THEN 'active'
        ELSE 'pending'
      END
      FROM trajectory_lifecycle_events e
      WHERE e.organization_id = d.organization_id
        AND e.delegation_record_id = d.record_id
        AND e.event_type <> 'CORRECTION_RECORDED'
        AND julianday(e.effective_at) <= julianday('now')
      ORDER BY julianday(e.effective_at) DESC, julianday(e.occurred_at) DESC, e.event_id DESC
      LIMIT 1
    ), 'pending')
  END,
  COALESCE((
    SELECT e.effective_at
    FROM trajectory_lifecycle_events e
    WHERE e.organization_id = d.organization_id
      AND e.delegation_record_id = d.record_id
      AND julianday(e.effective_at) <= julianday('now')
    ORDER BY julianday(e.effective_at) DESC, julianday(e.occurred_at) DESC, e.event_id DESC
    LIMIT 1
  ), d.issued_at),
  (
    SELECT e.event_id
    FROM trajectory_lifecycle_events e
    WHERE e.organization_id = d.organization_id
      AND e.delegation_record_id = d.record_id
      AND julianday(e.effective_at) <= julianday('now')
    ORDER BY julianday(e.effective_at) DESC, julianday(e.occurred_at) DESC, e.event_id DESC
    LIMIT 1
  ),
  d.created_at
FROM trajectory_dprs d
WHERE NOT EXISTS (
  SELECT 1 FROM trajectory_lifecycle_heads h
  WHERE h.organization_id = d.organization_id
    AND h.delegation_record_id = d.record_id
);

CREATE INDEX IF NOT EXISTS idx_trajectory_lifecycle_heads_state
  ON trajectory_lifecycle_heads (organization_id, state, updated_at);

-- Every permit is bound to the exact lifecycle version of every DPR in its
-- parent chain. Claim-time SQL compares these versions atomically.
CREATE TABLE IF NOT EXISTS trajectory_permit_lifecycle_bindings (
  permit_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  delegation_record_id TEXT NOT NULL,
  lifecycle_version INTEGER NOT NULL CHECK (lifecycle_version >= 0),
  PRIMARY KEY (permit_id, delegation_record_id),
  FOREIGN KEY (permit_id) REFERENCES trajectory_permits (permit_id),
  FOREIGN KEY (organization_id, delegation_record_id)
    REFERENCES trajectory_lifecycle_heads (organization_id, delegation_record_id)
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
