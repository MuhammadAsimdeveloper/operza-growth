-- Migration 060: Durable agency-wide AI budgets and monthly usage rollups.
-- These tables are agency scoped (not location scoped) so usage aggregates across all locations.

CREATE TABLE IF NOT EXISTS ai_agency_ai_budgets (
  agency_id uuid PRIMARY KEY,
  monthly_budget_microcents bigint NOT NULL DEFAULT 50000000
    CHECK (monthly_budget_microcents >= 0),
  alert_threshold_percent integer NOT NULL DEFAULT 80
    CHECK (alert_threshold_percent BETWEEN 1 AND 100),
  hard_limit boolean NOT NULL DEFAULT true,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_agency_usage_monthly (
  agency_id uuid NOT NULL,
  month_start date NOT NULL,
  input_tokens bigint NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens bigint NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  embedding_tokens bigint NOT NULL DEFAULT 0 CHECK (embedding_tokens >= 0),
  voice_seconds bigint NOT NULL DEFAULT 0 CHECK (voice_seconds >= 0),
  cost_microcents bigint NOT NULL DEFAULT 0 CHECK (cost_microcents >= 0),
  events bigint NOT NULL DEFAULT 0 CHECK (events >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, month_start)
);

ALTER TABLE ai_agency_ai_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_agency_ai_budgets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_agency_ai_budgets_scope ON ai_agency_ai_budgets;
CREATE POLICY ai_agency_ai_budgets_scope ON ai_agency_ai_budgets
  USING (agency_id = nullif(current_setting('app.agency_id', true), '')::uuid)
  WITH CHECK (agency_id = nullif(current_setting('app.agency_id', true), '')::uuid);

ALTER TABLE ai_agency_usage_monthly ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_agency_usage_monthly FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_agency_usage_monthly_scope ON ai_agency_usage_monthly;
CREATE POLICY ai_agency_usage_monthly_scope ON ai_agency_usage_monthly
  USING (agency_id = nullif(current_setting('app.agency_id', true), '')::uuid)
  WITH CHECK (agency_id = nullif(current_setting('app.agency_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_app') THEN
    GRANT SELECT, INSERT, UPDATE ON ai_agency_ai_budgets, ai_agency_usage_monthly TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE ON ai_agency_ai_budgets, ai_agency_usage_monthly TO operza_worker;
  END IF;
END $$;
