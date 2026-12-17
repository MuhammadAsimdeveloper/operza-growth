-- Migration 064: tenant-scoped media metadata for S3-compatible object storage.

CREATE TABLE IF NOT EXISTS media_assets (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('image', 'video', 'document')),
  folder text NOT NULL DEFAULT 'General',
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  sha256 text,
  object_key text NOT NULL,
  storage_provider text NOT NULL CHECK (storage_provider IN ('s3-compatible', 'local')),
  scan_status text NOT NULL DEFAULT 'clean'
    CHECK (scan_status IN ('pending', 'clean', 'infected', 'scanner_unavailable')),
  publicly_accessible boolean NOT NULL DEFAULT true,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  UNIQUE (agency_id, location_id, object_key),
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE
);

-- Public URLs contain only a random asset UUID. This minimal index resolves
-- that UUID to a tenant; full media metadata remains protected by media_assets RLS.
CREATE TABLE IF NOT EXISTS media_public_index (
  asset_id uuid PRIMARY KEY,
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (agency_id, location_id, asset_id)
    REFERENCES media_assets(agency_id, location_id, id) ON DELETE CASCADE
);

ALTER TABLE media_public_index ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_public_index FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS media_public_index_public_lookup ON media_public_index;
CREATE POLICY media_public_index_public_lookup ON media_public_index
  FOR SELECT USING (true);
DROP POLICY IF EXISTS media_public_index_tenant_write ON media_public_index;
CREATE POLICY media_public_index_tenant_write ON media_public_index
  FOR ALL
  USING (
    agency_id = nullif(current_setting('app.agency_id', true), '')::uuid
    AND location_id = nullif(current_setting('app.location_id', true), '')::uuid
  )
  WITH CHECK (
    agency_id = nullif(current_setting('app.agency_id', true), '')::uuid
    AND location_id = nullif(current_setting('app.location_id', true), '')::uuid
  );

-- Backfill public lookup entries if the media table already contains records.
INSERT INTO media_public_index (asset_id, agency_id, location_id)
SELECT id, agency_id, location_id
FROM media_assets
WHERE publicly_accessible = true
ON CONFLICT (asset_id) DO NOTHING;

CREATE INDEX IF NOT EXISTS media_assets_folder_idx
  ON media_assets (agency_id, location_id, folder, created_at DESC);
CREATE INDEX IF NOT EXISTS media_assets_kind_idx
  ON media_assets (agency_id, location_id, kind, created_at DESC);

ALTER TABLE media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_assets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS media_assets_tenant_scope ON media_assets;
CREATE POLICY media_assets_tenant_scope ON media_assets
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON media_assets TO operza_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON media_public_index TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON media_assets TO operza_worker;
    GRANT SELECT, INSERT, UPDATE, DELETE ON media_public_index TO operza_worker;
  END IF;
END $$;
