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

-- Public slugs must be globally unique because the public route has no
-- tenant selector. Resolve invalid/duplicate legacy slugs before migrating.
DO $body$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM forms
    WHERE status = 'published' AND published = true
      AND NULLIF(trim(public_slug), '') IS NOT NULL
      AND lower(trim(public_slug)) !~ '^[a-z0-9][a-z0-9-]{0,79}$'
  ) THEN
    RAISE EXCEPTION 'Invalid published form public slugs exist. Resolve them before applying migration 066.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM forms
    WHERE status = 'published' AND published = true
    GROUP BY COALESCE(NULLIF(lower(trim(public_slug)), ''), id::text)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate published form public slugs exist. Resolve them before applying migration 066.';
  END IF;
END $body$;

-- Backfill existing published forms. Forms without a custom public slug use
-- their stable UUID, matching the public link fallback.
INSERT INTO forms_public_index (slug, agency_id, location_id, form_id)
SELECT COALESCE(NULLIF(lower(trim(public_slug)), ''), id::text),
       agency_id, location_id, id
FROM forms
WHERE status = 'published'
  AND published = true;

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

DO $roles$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON forms_public_index TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON forms_public_index TO operza_worker;
  END IF;
END $roles$;
