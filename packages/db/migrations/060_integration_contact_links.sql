-- Migration 060: tenant-scoped external CRM record links.
-- This records a provider receipt against a local record; it never stores tokens.

CREATE TABLE IF NOT EXISTS integration_contact_links (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL,
  local_record_id text NOT NULL,
  external_record_id text NOT NULL,
  external_record_type text NOT NULL DEFAULT 'contact',
  sync_direction text NOT NULL DEFAULT 'outbound'
    CHECK (sync_direction IN ('inbound', 'outbound', 'two_way')),
  sync_status text NOT NULL DEFAULT 'synced'
    CHECK (sync_status IN ('synced', 'pending', 'conflict', 'error')),
  last_synced_at timestamptz NOT NULL DEFAULT now(),
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  UNIQUE (agency_id, location_id, connection_id, local_record_id, external_record_type),
  UNIQUE (agency_id, location_id, connection_id, external_record_id, external_record_type),
  FOREIGN KEY (agency_id, location_id, connection_id)
    REFERENCES integration_connections(agency_id, location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (agency_id, location_id)
    REFERENCES locations(agency_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS integration_contact_links_local_idx
  ON integration_contact_links (agency_id, location_id, local_record_id, connection_id);
CREATE INDEX IF NOT EXISTS integration_contact_links_external_idx
  ON integration_contact_links (agency_id, location_id, connection_id, external_record_id);

ALTER TABLE integration_contact_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_contact_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS integration_contact_links_tenant_scope ON integration_contact_links;
CREATE POLICY integration_contact_links_tenant_scope ON integration_contact_links
  USING (
    agency_id = nullif(current_setting('app.agency_id', true), '')::uuid
    AND location_id = nullif(current_setting('app.location_id', true), '')::uuid
  )
  WITH CHECK (
    agency_id = nullif(current_setting('app.agency_id', true), '')::uuid
    AND location_id = nullif(current_setting('app.location_id', true), '')::uuid
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON integration_contact_links TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON integration_contact_links TO operza_worker;
  END IF;
END $$;
