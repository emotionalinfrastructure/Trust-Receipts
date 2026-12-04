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
