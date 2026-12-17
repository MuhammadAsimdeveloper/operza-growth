-- Migration 061: immutable, tenant-scoped snapshots for AI agent configuration versions.

CREATE TABLE IF NOT EXISTS ai_agent_versions (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  configuration jsonb NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  UNIQUE (agency_id, location_id, agent_id, version),
  FOREIGN KEY (agency_id, location_id, agent_id)
    REFERENCES ai_agents(agency_id, location_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ai_agent_versions_lookup_idx
  ON ai_agent_versions (agency_id, location_id, agent_id, version DESC);

-- Preserve each existing agent's current configuration as its first available
-- snapshot. The export shape deliberately excludes tenant IDs and KB source IDs.
INSERT INTO ai_agent_versions (
  agency_id, location_id, agent_id, version, configuration
)
SELECT
  agency_id,
  location_id,
  id,
  GREATEST(1, version),
  jsonb_build_object(
    'name', name,
    'persona', persona,
    'systemPrompt', system_prompt,
    'provider', provider,
    'model', model,
    'maxSteps', max_steps,
    'maxTokensPerRun', max_tokens_per_run,
    'allowedTools', allowed_tools,
    'knowledgeBaseIds', '[]'::jsonb,
    'guardrails', jsonb_build_object(
      'requireApprovalForExternalActions',
      CASE lower(COALESCE(guardrails ->> 'requireApprovalForExternalActions', 'true'))
        WHEN 'false' THEN false
        ELSE true
      END
    ),
    'status', status
  )
FROM ai_agents
ON CONFLICT (agency_id, location_id, agent_id, version) DO NOTHING;

ALTER TABLE ai_agent_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_agent_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_agent_versions_tenant_scope ON ai_agent_versions;
CREATE POLICY ai_agent_versions_tenant_scope ON ai_agent_versions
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
    GRANT SELECT, INSERT ON ai_agent_versions TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT ON ai_agent_versions TO operza_worker;
  END IF;
END $$;
