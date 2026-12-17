-- Migration 065: one-time public cancellation tokens for event registrations.
ALTER TABLE event_registrations
  ADD COLUMN IF NOT EXISTS cancellation_token_hash text;

CREATE UNIQUE INDEX IF NOT EXISTS event_registration_cancellation_token_idx
  ON event_registrations (agency_id, location_id, cancellation_token_hash)
  WHERE cancellation_token_hash IS NOT NULL;

