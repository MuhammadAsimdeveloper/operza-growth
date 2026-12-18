-- Migration 066: minimal public published-form slug index.
-- Public lookup exposes only the slug-to-tenant/form mapping. Form configuration,
-- questions, completions and submissions remain behind tenant RLS.

CREATE TABLE IF NOT EXISTS forms_public_index (
  slug text PRIMARY KEY,
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  form_id uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  FOREIGN KEY (agency_id, location_id, form_id)
    REFERENCES forms(agency_id, location_id, id) ON DELETE CASCADE
);

-- Backfill existing published forms deterministically. If legacy data contains
-- duplicate public slugs, one mapping is retained and new conflicting writes fail.
INSERT INTO forms_public_index (slug, agency_id, location_id, form_id)
SELECT COALESCE(NULLIF(lower(trim(public_slug)), ''), id::text), agency_id, location_id, id
FROM forms
WHERE status = 'published'
  AND published = true
  AND COALESCE(NULLIF(lower(trim(public_slug)), ''), id::text) ~ '^[a-z0-9][a-z0-9-]{0,79}ORDER BY created_at ASC, id ASC
ON CONFLICT (slug) DO NOTHING;

CREATE INDEX IF NOT EXISTS forms_public_index_tenant_idx
  ON forms_public_index (agency_id, location_id, form_id);

ALTER TABLE forms_public_index ENABLE ROW LEVEL SECURITY;
ALTER TABLE forms_public_index FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS forms_public_index_public_lookup ON forms_public_index;
CREATE POLICY forms_public_index_public_lookup ON forms_public_index
  FOR SELECT USING (true);
DROP POLICY IF EXISTS forms_public_index_tenant_write ON forms_public_index;
CREATE POLICY forms_public_index_tenant_write ON forms_public_index
  FOR ALL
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON forms_public_index TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON forms_public_index TO operza_worker;
  END IF;
END $$;

ORDER BY created_at ASC, id ASC
ON CONFLICT (slug) DO NOTHING;

CREATE INDEX IF NOT EXISTS forms_public_index_tenant_idx
  ON forms_public_index (agency_id, location_id, form_id);

ALTER TABLE forms_public_index ENABLE ROW LEVEL SECURITY;
ALTER TABLE forms_public_index FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS forms_public_index_public_lookup ON forms_public_index;
CREATE POLICY forms_public_index_public_lookup ON forms_public_index
  FOR SELECT USING (true);
DROP POLICY IF EXISTS forms_public_index_tenant_write ON forms_public_index;
CREATE POLICY forms_public_index_tenant_write ON forms_public_index
  FOR ALL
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON forms_public_index TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON forms_public_index TO operza_worker;
  END IF;
END $$;
