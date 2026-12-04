-- Prevent duplicate permits for the same organization-scoped canonical action.
-- A claimed permit remains reserved permanently to prevent duplicate side effects.
CREATE UNIQUE INDEX IF NOT EXISTS idx_trajectory_single_active_permit_per_action
  ON trajectory_permits (organization_id, request_digest)
  WHERE state IN ('ISSUED', 'CLAIMED');
