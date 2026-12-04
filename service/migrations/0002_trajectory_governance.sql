PRAGMA foreign_keys = ON;

-- Immutable delegation provenance. Corrections are new linked records/events;
-- application code must never UPDATE or DELETE the original DPR.
CREATE TABLE IF NOT EXISTS trajectory_dprs (
  record_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  schema_version TEXT NOT NULL CHECK (schema_version = '0.1'),
  principal_id TEXT NOT NULL,
  delegate_id TEXT NOT NULL,
  parent_record_id TEXT,
  authority_validation_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (authority_validation_status = 'pending'),
  issued_at TEXT NOT NULL,
  effective_at TEXT NOT NULL,
  expires_at TEXT,
  record_digest TEXT NOT NULL CHECK (
    length(record_digest) = 71 AND substr(record_digest, 1, 7) = 'sha256:'
  ),
  record_json TEXT NOT NULL,
  created_by_key_prefix TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (organization_id, record_id),
  FOREIGN KEY (organization_id, parent_record_id)
    REFERENCES trajectory_dprs (organization_id, record_id)
);

CREATE INDEX IF NOT EXISTS idx_trajectory_dprs_org_principal
  ON trajectory_dprs (organization_id, principal_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trajectory_dprs_org_delegate
  ON trajectory_dprs (organization_id, delegate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trajectory_dprs_parent
  ON trajectory_dprs (organization_id, parent_record_id);

-- Authority validation is a separate append-only attestation. A DPR submitter
-- cannot validate their own record using the same API credential. This is an
-- organizational control, not a substitute for cryptographic source proof.
CREATE TABLE IF NOT EXISTS trajectory_authority_validation_events (
  event_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  delegation_record_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('validated', 'invalid')),
  validator_key_prefix TEXT NOT NULL,
  evidence_reference TEXT NOT NULL,
  validation_basis TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  event_json TEXT NOT NULL,
  FOREIGN KEY (organization_id, delegation_record_id)
    REFERENCES trajectory_dprs (organization_id, record_id)
);

CREATE INDEX IF NOT EXISTS idx_trajectory_authority_validation_latest
  ON trajectory_authority_validation_events (organization_id, delegation_record_id, occurred_at DESC);

-- This profile permits one initial authority attestation per DPR. A correction
-- or re-attestation requires a separately specified supersession workflow.
CREATE UNIQUE INDEX IF NOT EXISTS idx_trajectory_authority_one_attestation_per_dpr
  ON trajectory_authority_validation_events (organization_id, delegation_record_id);

CREATE TRIGGER IF NOT EXISTS trg_trajectory_authority_validation_no_update
BEFORE UPDATE ON trajectory_authority_validation_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory authority validation events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_authority_validation_no_delete
BEFORE DELETE ON trajectory_authority_validation_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory authority validation events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_dprs_no_update
BEFORE UPDATE ON trajectory_dprs
BEGIN
  SELECT RAISE(ABORT, 'trajectory DPR records are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_dprs_no_delete
BEFORE DELETE ON trajectory_dprs
BEGIN
  SELECT RAISE(ABORT, 'trajectory DPR records are append-only');
END;

-- Lifecycle changes are append-only events. Effective state is derived from
-- the event stream and DPR temporal bounds; no status column is stored on DPR.
CREATE TABLE IF NOT EXISTS trajectory_lifecycle_events (
  event_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  delegation_record_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'ACTIVATED',
    'SUSPENDED',
    'SUSPENSION_LIFTED',
    'REVOKED',
    'EXPIRY_OBSERVED',
    'CORRECTION_RECORDED'
  )),
  occurred_at TEXT NOT NULL,
  effective_at TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN (
    'principal',
    'authorized_administrator',
    'governance_service',
    'reviewer',
    'system'
  )),
  authority_reference TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  evidence_references_json TEXT NOT NULL,
  event_digest TEXT NOT NULL CHECK (
    length(event_digest) = 71 AND substr(event_digest, 1, 7) = 'sha256:'
  ),
  event_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (organization_id, delegation_record_id)
    REFERENCES trajectory_dprs (organization_id, record_id)
);

CREATE INDEX IF NOT EXISTS idx_trajectory_lifecycle_record_effective
  ON trajectory_lifecycle_events (organization_id, delegation_record_id, effective_at, occurred_at);

CREATE TRIGGER IF NOT EXISTS trg_trajectory_lifecycle_no_update
BEFORE UPDATE ON trajectory_lifecycle_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory lifecycle events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_lifecycle_no_delete
BEFORE DELETE ON trajectory_lifecycle_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory lifecycle events are append-only');
END;

-- Immutable decision snapshot. The existing decisions table remains the
-- v0.2.0-alpha.1 receipt workflow; this table stores extension decisions.
CREATE TABLE IF NOT EXISTS trajectory_authorization_decisions (
  decision_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  delegation_record_id TEXT NOT NULL,
  action_id TEXT NOT NULL,
  request_digest TEXT NOT NULL CHECK (
    length(request_digest) = 71 AND substr(request_digest, 1, 7) = 'sha256:'
  ),
  decision TEXT NOT NULL CHECK (decision IN (
    'ALLOW',
    'DENY',
    'REQUIRE_CONFIRMATION',
    'INDETERMINATE'
  )),
  decision_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (organization_id, delegation_record_id)
    REFERENCES trajectory_dprs (organization_id, record_id)
);

CREATE INDEX IF NOT EXISTS idx_trajectory_decisions_org_created
  ON trajectory_authorization_decisions (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trajectory_decisions_action
  ON trajectory_authorization_decisions (organization_id, action_id, request_digest);

CREATE TRIGGER IF NOT EXISTS trg_trajectory_decisions_no_update
BEFORE UPDATE ON trajectory_authorization_decisions
BEGIN
  SELECT RAISE(ABORT, 'trajectory authorization decisions are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_decisions_no_delete
BEFORE DELETE ON trajectory_authorization_decisions
BEGIN
  SELECT RAISE(ABORT, 'trajectory authorization decisions are append-only');
END;

-- Opaque one-use permit state. Only the token hash is stored. A successful
-- atomic ISSUED -> CLAIMED transition consumes the execution opportunity
-- before the provider call; a claimed permit must never be replayed.
CREATE TABLE IF NOT EXISTS trajectory_permits (
  permit_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  decision_id TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  request_digest TEXT NOT NULL CHECK (
    length(request_digest) = 71 AND substr(request_digest, 1, 7) = 'sha256:'
  ),
  state TEXT NOT NULL CHECK (state IN ('ISSUED', 'CLAIMED', 'REVOKED', 'EXPIRED')),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  claimed_at TEXT,
  FOREIGN KEY (decision_id) REFERENCES trajectory_authorization_decisions (decision_id)
);

CREATE INDEX IF NOT EXISTS idx_trajectory_permits_org_state_expiry
  ON trajectory_permits (organization_id, state, expires_at);

CREATE TRIGGER IF NOT EXISTS trg_trajectory_permits_valid_transition
BEFORE UPDATE OF state ON trajectory_permits
WHEN NOT (
  OLD.state = 'ISSUED' AND NEW.state IN ('CLAIMED', 'REVOKED', 'EXPIRED')
)
BEGIN
  SELECT RAISE(ABORT, 'invalid or replayed trajectory permit transition');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_permits_no_delete
BEFORE DELETE ON trajectory_permits
BEGIN
  SELECT RAISE(ABORT, 'trajectory permit records cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_permits_immutable_fields
BEFORE UPDATE ON trajectory_permits
WHEN
  NEW.permit_id IS NOT OLD.permit_id OR
  NEW.organization_id IS NOT OLD.organization_id OR
  NEW.decision_id IS NOT OLD.decision_id OR
  NEW.token_hash IS NOT OLD.token_hash OR
  NEW.request_digest IS NOT OLD.request_digest OR
  NEW.issued_at IS NOT OLD.issued_at OR
  NEW.expires_at IS NOT OLD.expires_at OR
  (
    NEW.claimed_at IS NOT OLD.claimed_at AND NOT (
      OLD.state = 'ISSUED' AND
      NEW.state = 'CLAIMED' AND
      OLD.claimed_at IS NULL AND
      NEW.claimed_at IS NOT NULL
    )
  )
BEGIN
  SELECT RAISE(ABORT, 'trajectory permit identity and binding fields are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_permits_claim_requires_timestamp
BEFORE UPDATE OF state ON trajectory_permits
WHEN OLD.state = 'ISSUED' AND NEW.state = 'CLAIMED' AND NEW.claimed_at IS NULL
BEGIN
  SELECT RAISE(ABORT, 'claimed trajectory permit requires claimed_at');
END;

-- Append-only evidence of permit issue/claim/revoke/expiry transitions.
CREATE TABLE IF NOT EXISTS trajectory_permit_events (
  event_id TEXT PRIMARY KEY,
  permit_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('ISSUED', 'CLAIMED', 'REVOKED', 'EXPIRED')),
  actor_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  event_json TEXT NOT NULL,
  FOREIGN KEY (permit_id) REFERENCES trajectory_permits (permit_id)
);

CREATE INDEX IF NOT EXISTS idx_trajectory_permit_events_permit
  ON trajectory_permit_events (permit_id, occurred_at);

CREATE TRIGGER IF NOT EXISTS trg_trajectory_permit_events_no_update
BEFORE UPDATE ON trajectory_permit_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory permit events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_permit_events_no_delete
BEFORE DELETE ON trajectory_permit_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory permit events are append-only');
END;
