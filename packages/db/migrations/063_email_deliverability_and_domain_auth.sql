-- Migration 063: tenant-scoped email deliverability ledger, suppression list, and auth DNS observations.

CREATE TABLE IF NOT EXISTS email_delivery_events (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('sendgrid')),
  provider_event_id text NOT NULL,
  provider_message_id text,
  message_id uuid,
  contact_id uuid,
  event_type text NOT NULL,
  delivery_status text,
  email_sha256 text,
  event_timestamp timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  UNIQUE (agency_id, location_id, provider, provider_event_id),
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE,
  FOREIGN KEY (agency_id, location_id, message_id)
    REFERENCES messages(agency_id, location_id, id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS email_delivery_events_message_idx
  ON email_delivery_events (agency_id, location_id, message_id, created_at DESC);
CREATE INDEX IF NOT EXISTS email_delivery_events_type_idx
  ON email_delivery_events (agency_id, location_id, event_type, created_at DESC);

ALTER TABLE email_delivery_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_delivery_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_delivery_events_tenant_scope ON email_delivery_events;
CREATE POLICY email_delivery_events_tenant_scope ON email_delivery_events
  USING (
    agency_id = nullif(current_setting('app.agency_id', true), '')::uuid
    AND location_id = nullif(current_setting('app.location_id', true), '')::uuid
  )
  WITH CHECK (
    agency_id = nullif(current_setting('app.agency_id', true), '')::uuid
    AND location_id = nullif(current_setting('app.location_id', true), '')::uuid
  );

CREATE TABLE IF NOT EXISTS email_suppressions (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  channel text NOT NULL DEFAULT 'email' CHECK (channel = 'email'),
  email_sha256 text NOT NULL,
  suppression_type text NOT NULL CHECK (suppression_type IN ('hard_bounce', 'spam_report', 'unsubscribe', 'manual')),
  source_provider text NOT NULL DEFAULT 'sendgrid',
  source_event_id text,
  contact_id uuid,
  reason_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  UNIQUE (agency_id, location_id, channel, email_sha256),
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE
);

ALTER TABLE email_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_suppressions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_suppressions_tenant_scope ON email_suppressions;
CREATE POLICY email_suppressions_tenant_scope ON email_suppressions
  USING (
    agency_id = nullif(current_setting('app.agency_id', true), '')::uuid
    AND location_id = nullif(current_setting('app.location_id', true), '')::uuid
  )
  WITH CHECK (
    agency_id = nullif(current_setting('app.agency_id', true), '')::uuid
    AND location_id = nullif(current_setting('app.location_id', true), '')::uuid
  );

CREATE TABLE IF NOT EXISTS email_auth_domains (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  domain text NOT NULL,
  provider text NOT NULL DEFAULT 'sendgrid',
  status text NOT NULL DEFAULT 'pending_dns'
    CHECK (status IN ('pending_dns', 'verified', 'failed', 'unavailable')),
  required_records jsonb NOT NULL DEFAULT '[]'::jsonb,
  observed_records jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  UNIQUE (agency_id, location_id, domain, provider),
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE
);

ALTER TABLE email_auth_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_auth_domains FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_auth_domains_tenant_scope ON email_auth_domains;
CREATE POLICY email_auth_domains_tenant_scope ON email_auth_domains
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON email_delivery_events, email_suppressions, email_auth_domains TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE ON email_delivery_events, email_suppressions, email_auth_domains TO operza_worker;
  END IF;
END $$;
