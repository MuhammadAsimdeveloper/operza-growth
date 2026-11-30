-- Migration 055: Zero-Trust Data Access Policies & Agency Teams
CREATE TABLE IF NOT EXISTS agency_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  location_id uuid,
  name text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE agency_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_teams FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agency_teams_tenant_isolation ON agency_teams;
CREATE POLICY agency_teams_tenant_isolation ON agency_teams
  USING (agency_id = NULLIF(current_setting('app.agency_id', true), '')::uuid)
  WITH CHECK (agency_id = NULLIF(current_setting('app.agency_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS agency_team_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES agency_teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team_id, user_id)
);

ALTER TABLE agency_team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_team_members FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agency_team_members_tenant_isolation ON agency_team_members;
CREATE POLICY agency_team_members_tenant_isolation ON agency_team_members
  USING (agency_id = NULLIF(current_setting('app.agency_id', true), '')::uuid)
  WITH CHECK (agency_id = NULLIF(current_setting('app.agency_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS agency_access_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  subject_type text NOT NULL CHECK (subject_type IN ('user', 'all_active_users', 'team', 'exclusion')),
  subject_id text,
  module text NOT NULL,
  permission text NOT NULL,
  data_scope text NOT NULL CHECK (data_scope IN ('own', 'assigned', 'team', 'location', 'agency', 'none')),
  location_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  effect text NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow', 'deny')),
  expires_at timestamptz,
  granted_by text NOT NULL,
  revoked_at timestamptz,
  revoked_by text,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE agency_access_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_access_policies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agency_access_policies_tenant_isolation ON agency_access_policies;
CREATE POLICY agency_access_policies_tenant_isolation ON agency_access_policies
  USING (agency_id = NULLIF(current_setting('app.agency_id', true), '')::uuid)
  WITH CHECK (agency_id = NULLIF(current_setting('app.agency_id', true), '')::uuid);

CREATE INDEX IF NOT EXISTS idx_agency_access_policies_lookup
  ON agency_access_policies (agency_id, module, permission, subject_type)
  WHERE revoked_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE agency_teams, agency_team_members, agency_access_policies TO operza_app, operza_worker;
