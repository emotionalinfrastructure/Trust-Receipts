-- Bind authorization credentials to the delegated actor identity.
-- This prevents organization-level API keys from asserting arbitrary delegate IDs.
ALTER TABLE api_keys ADD COLUMN subject_id TEXT;
ALTER TABLE api_keys ADD COLUMN subject_type TEXT
  CHECK (subject_type IS NULL OR subject_type IN ('delegate', 'human', 'organization', 'administrator'));

CREATE INDEX IF NOT EXISTS idx_api_keys_org_subject
  ON api_keys (organization_id, subject_type, subject_id);

-- A one-use permit may have at most one claim event, even under concurrent requests.
CREATE UNIQUE INDEX IF NOT EXISTS idx_trajectory_permit_single_claim
  ON trajectory_permit_events (permit_id)
  WHERE event_type = 'CLAIMED';

CREATE UNIQUE INDEX IF NOT EXISTS idx_trajectory_permit_single_issue
  ON trajectory_permit_events (permit_id)
  WHERE event_type = 'ISSUED';
CREATE UNIQUE INDEX IF NOT EXISTS idx_trajectory_permit_single_revoke
  ON trajectory_permit_events (permit_id)
  WHERE event_type = 'REVOKED';

CREATE UNIQUE INDEX IF NOT EXISTS idx_trajectory_permit_single_expire
  ON trajectory_permit_events (permit_id)
  WHERE event_type = 'EXPIRED';

-- Human/principal confirmation is an independent append-only attestation.
-- The confirming credential must be bound to the DPR principal identity.
CREATE TABLE IF NOT EXISTS trajectory_human_confirmation_events (
  event_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  delegation_record_id TEXT NOT NULL,
  action_digest TEXT NOT NULL CHECK (
    length(action_digest) = 71 AND substr(action_digest, 1, 7) = 'sha256:'
  ),
  recipient TEXT,
  confirmer_subject_id TEXT NOT NULL,
  confirmer_key_prefix TEXT NOT NULL,
  confirmation_reference TEXT NOT NULL,
  confirmed_at TEXT NOT NULL,
  event_json TEXT NOT NULL,
  FOREIGN KEY (decision_id) REFERENCES trajectory_authorization_decisions (decision_id),
  FOREIGN KEY (organization_id, delegation_record_id)
    REFERENCES trajectory_dprs (organization_id, record_id),
  UNIQUE (decision_id)
);

CREATE INDEX IF NOT EXISTS idx_trajectory_confirmation_action
  ON trajectory_human_confirmation_events (organization_id, delegation_record_id, action_digest);

-- Link a persisted authorization decision to the single confirmation event
-- used to authorize that decision. The value is written at decision creation.
ALTER TABLE trajectory_authorization_decisions
  ADD COLUMN confirmation_event_id TEXT REFERENCES trajectory_human_confirmation_events (event_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_trajectory_decision_confirmation_once
  ON trajectory_authorization_decisions (confirmation_event_id)
  WHERE confirmation_event_id IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_confirmations_no_update
BEFORE UPDATE ON trajectory_human_confirmation_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory human confirmation events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_trajectory_confirmations_no_delete
BEFORE DELETE ON trajectory_human_confirmation_events
BEGIN
  SELECT RAISE(ABORT, 'trajectory human confirmation events are append-only');
END;

-- A human confirmation authorizes one exact action digest once. Consumption is
-- append-only and committed in the same D1 batch as permit issuance.
CREATE TABLE IF NOT EXISTS trajectory_confirmation_consumption_events (
  event_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  confirmation_event_id TEXT NOT NULL UNIQUE,
  decision_id TEXT NOT NULL,
  permit_id TEXT NOT NULL UNIQUE,
  consumed_at TEXT NOT NULL,
  event_json TEXT NOT NULL,
  FOREIGN KEY (confirmation_event_id) REFERENCES trajectory_human_confirmation_events (event_id),
  FOREIGN KEY (decision_id) REFERENCES trajectory_authorization_decisions (decision_id),
  FOREIGN KEY (permit_id) REFERENCES trajectory_permits (permit_id)
);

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
