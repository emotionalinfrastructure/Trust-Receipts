-- Bind each principal confirmation event to at most one subsequent authorization decision.
-- The confirmation event remains append-only; the decision row records consumption.
ALTER TABLE trajectory_authorization_decisions
  ADD COLUMN confirmation_event_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_trajectory_confirmation_single_use
  ON trajectory_authorization_decisions (confirmation_event_id)
  WHERE confirmation_event_id IS NOT NULL;
