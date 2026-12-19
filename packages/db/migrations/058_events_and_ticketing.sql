-- Migration 058: Events, ticket types and attendee registrations.
-- Public event index intentionally contains only published slugs and tenant IDs;
-- event details and attendee data remain behind tenant-scoped FORCE RLS.

CREATE TABLE IF NOT EXISTS events (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  slug text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  timezone text NOT NULL DEFAULT 'UTC',
  venue_name text NOT NULL DEFAULT '',
  venue_address text NOT NULL DEFAULT '',
  online_url text NOT NULL DEFAULT '',
  capacity integer CHECK (capacity IS NULL OR (capacity > 0 AND capacity <= 1000000)),
  currency char(3) NOT NULL DEFAULT 'USD',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'cancelled', 'completed')),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE,
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS events_tenant_start_idx
  ON events (agency_id, location_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS events_tenant_status_idx
  ON events (agency_id, location_id, status, starts_at);

CREATE TABLE IF NOT EXISTS event_ticket_types (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  name text NOT NULL,
  price_minor bigint NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  currency char(3) NOT NULL DEFAULT 'USD',
  capacity integer CHECK (capacity IS NULL OR (capacity > 0 AND capacity <= 1000000)),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  UNIQUE (agency_id, location_id, event_id, id),
  FOREIGN KEY (agency_id, location_id, event_id)
    REFERENCES events(agency_id, location_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS event_ticket_types_event_idx
  ON event_ticket_types (agency_id, location_id, event_id, status);

CREATE TABLE IF NOT EXISTS event_registrations (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  ticket_type_id uuid NOT NULL,
  attendee_name text NOT NULL,
  attendee_email text NOT NULL,
  attendee_phone text NOT NULL DEFAULT '',
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  ticket_code text NOT NULL,
  status text NOT NULL DEFAULT 'registered'
    CHECK (status IN ('pending_payment', 'registered', 'cancelled', 'checked_in')),
  idempotency_key text,
  hold_expires_at timestamptz,
  registered_at timestamptz NOT NULL DEFAULT now(),
  checked_in_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  FOREIGN KEY (agency_id, location_id, event_id)
    REFERENCES events(agency_id, location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (agency_id, location_id, event_id, ticket_type_id)
    REFERENCES event_ticket_types(agency_id, location_id, event_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS event_registrations_ticket_code_idx
  ON event_registrations (ticket_code);
CREATE UNIQUE INDEX IF NOT EXISTS event_registrations_idempotency_idx
  ON event_registrations (agency_id, location_id, event_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS event_registrations_attendees_idx
  ON event_registrations (agency_id, location_id, event_id, registered_at DESC);
CREATE INDEX IF NOT EXISTS event_registrations_capacity_idx
  ON event_registrations (agency_id, location_id, event_id, ticket_type_id, status);

-- Intentionally public and minimal: no PII or event description is stored here.
-- This enables public slug resolution before the tenant's RLS context is known.
CREATE TABLE IF NOT EXISTS event_public_index (
  slug text PRIMARY KEY,
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  event_id uuid NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (agency_id, location_id, event_id)
    REFERENCES events(agency_id, location_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS event_public_index_tenant_idx
  ON event_public_index (agency_id, location_id, event_id);

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['events', 'event_ticket_types', 'event_registrations']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_scope ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_tenant_scope ON %I
       USING (
         agency_id = nullif(current_setting(''app.agency_id'', true), '''')::uuid
         AND location_id = nullif(current_setting(''app.location_id'', true), '''')::uuid
       )
       WITH CHECK (
         agency_id = nullif(current_setting(''app.agency_id'', true), '''')::uuid
         AND location_id = nullif(current_setting(''app.location_id'', true), '''')::uuid
       )',
      tbl, tbl
    );
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON events, event_ticket_types, event_registrations TO operza_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON event_public_index TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE ON events, event_ticket_types, event_registrations TO operza_worker;
    GRANT SELECT ON event_public_index TO operza_worker;
  END IF;
END $$;
