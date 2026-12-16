-- Migration 056: Zero-Trust Structural Integrity, Composite Tenant FKs, Policy Uniqueness & Task Ownership

-- 1. Task ownership columns (preserving existing assigned_to)
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS owner_user_id text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS created_by text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS team_id uuid;

CREATE INDEX IF NOT EXISTS idx_tasks_owner_user
  ON tasks (agency_id, location_id, owner_user_id)
  WHERE owner_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_team
  ON tasks (agency_id, location_id, team_id)
  WHERE team_id IS NOT NULL;

-- 2. Composite tenant-aware foreign keys on agency_teams & agency_team_members
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_agency_teams_agency_id_id'
  ) THEN
    ALTER TABLE agency_teams ADD CONSTRAINT uq_agency_teams_agency_id_id UNIQUE (agency_id, id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_agency_teams_agency_location'
  ) THEN
    ALTER TABLE agency_teams
      ADD CONSTRAINT fk_agency_teams_agency_location
      FOREIGN KEY (agency_id, location_id)
      REFERENCES locations (agency_id, id)
      ON DELETE SET NULL (location_id);
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'agency_team_members_team_id_fkey'
  ) THEN
    ALTER TABLE agency_team_members DROP CONSTRAINT agency_team_members_team_id_fkey;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_agency_team_members_agency_team'
  ) THEN
    ALTER TABLE agency_team_members
      ADD CONSTRAINT fk_agency_team_members_agency_team
      FOREIGN KEY (agency_id, team_id)
      REFERENCES agency_teams (agency_id, id)
      ON DELETE CASCADE;
  END IF;
END $$;

-- 3. Prevent duplicate active policies under concurrent grant/exclusion requests
CREATE UNIQUE INDEX IF NOT EXISTS idx_agency_access_policies_active_unique
  ON agency_access_policies (agency_id, subject_type, COALESCE(subject_id, ''), module, permission, effect)
  WHERE revoked_at IS NULL;

-- 4. Policy revision counter on agencies for cross-instance cache busting / audit correlation
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS access_policy_revision bigint NOT NULL DEFAULT 1;
