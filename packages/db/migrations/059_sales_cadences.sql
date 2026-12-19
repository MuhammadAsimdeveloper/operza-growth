-- Migration 059: Manual-first Sales Cadences and CRM Activity Timeline.
-- Cadence actions are explicit human tasks; this release does not send customer messages.

CREATE TABLE IF NOT EXISTS sales_cadences (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  steps jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(steps) = 'array'),
  exit_conditions jsonb NOT NULL DEFAULT '{"onReply":true,"onAppointmentBooked":true,"onDealClosed":true,"onOptOut":true}'::jsonb
    CHECK (jsonb_typeof(exit_conditions) = 'object'),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS sales_cadences_location_status_idx
  ON sales_cadences (agency_id, location_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS sales_cadence_enrollments (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cadence_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  opportunity_id uuid,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'completed', 'stopped')),
  total_steps integer NOT NULL CHECK (total_steps BETWEEN 1 AND 30),
  completed_steps integer NOT NULL DEFAULT 0 CHECK (completed_steps BETWEEN 0 AND total_steps),
  start_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  stopped_at timestamptz,
  stop_reason text,
  enrolled_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  FOREIGN KEY (agency_id, location_id, cadence_id)
    REFERENCES sales_cadences(agency_id, location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS sales_cadence_one_active_enrollment_idx
  ON sales_cadence_enrollments (
    agency_id, location_id, cadence_id, contact_id,
    COALESCE(opportunity_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE status IN ('active', 'paused');

CREATE INDEX IF NOT EXISTS sales_cadence_enrollments_contact_idx
  ON sales_cadence_enrollments (agency_id, location_id, contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sales_cadence_enrollments_cadence_idx
  ON sales_cadence_enrollments (agency_id, location_id, cadence_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS sales_cadence_step_executions (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL,
  cadence_step_id text NOT NULL,
  step_type text NOT NULL CHECK (step_type IN ('task', 'call', 'email')),
  task_id uuid,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  scheduled_at timestamptz NOT NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  UNIQUE (agency_id, location_id, enrollment_id, cadence_step_id),
  FOREIGN KEY (agency_id, location_id, enrollment_id)
    REFERENCES sales_cadence_enrollments(agency_id, location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS sales_cadence_step_tasks_idx
  ON sales_cadence_step_executions (agency_id, location_id, task_id)
  WHERE task_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sales_cadence_events (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cadence_id uuid NOT NULL,
  enrollment_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  opportunity_id uuid,
  event_type text NOT NULL CHECK (event_type IN (
    'enrolled', 'step_task_created', 'step_completed',
    'paused', 'resumed', 'stopped', 'completed'
  )),
  actor_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  FOREIGN KEY (agency_id, location_id, cadence_id)
    REFERENCES sales_cadences(agency_id, location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (agency_id, location_id, enrollment_id)
    REFERENCES sales_cadence_enrollments(agency_id, location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS sales_cadence_events_contact_idx
  ON sales_cadence_events (agency_id, location_id, contact_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS sales_cadence_events_enrollment_idx
  ON sales_cadence_events (agency_id, location_id, enrollment_id, occurred_at DESC);

-- Link generated manual tasks to exactly one cadence step. The unique partial
-- index is an idempotency guard: a repeated enrollment request cannot duplicate tasks.
ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS cadence_enrollment_id uuid,
  ADD COLUMN IF NOT EXISTS cadence_step_id text;

ALTER TABLE tasks
  ADD CONSTRAINT tasks_cadence_enrollment_fk
  FOREIGN KEY (agency_id, location_id, cadence_enrollment_id)
  REFERENCES sales_cadence_enrollments(agency_id, location_id, id)
  ON DELETE SET NULL (cadence_enrollment_id);

CREATE UNIQUE INDEX IF NOT EXISTS tasks_cadence_step_unique_idx
  ON tasks (agency_id, location_id, cadence_enrollment_id, cadence_step_id)
  WHERE cadence_enrollment_id IS NOT NULL AND cadence_step_id IS NOT NULL;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'sales_cadences',
    'sales_cadence_enrollments',
    'sales_cadence_step_executions',
    'sales_cadence_events'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_scope ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_tenant_scope ON %I USING (
        agency_id = nullif(current_setting(''app.agency_id'', true), '''')::uuid
        AND location_id = nullif(current_setting(''app.location_id'', true), '''')::uuid
      ) WITH CHECK (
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON sales_cadences, sales_cadence_enrollments,
      sales_cadence_step_executions, sales_cadence_events TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE ON sales_cadences, sales_cadence_enrollments,
      sales_cadence_step_executions, sales_cadence_events TO operza_worker;
  END IF;
END $$;
