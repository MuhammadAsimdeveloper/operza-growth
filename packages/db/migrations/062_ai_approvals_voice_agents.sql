-- Migration 062: one-time approval evidence for bounded AI tool execution and Voice Agent configuration.
ALTER TABLE ai_tool_calls
  ADD COLUMN IF NOT EXISTS input_digest text,
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS approval_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by text,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_consumed_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_note text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_tool_calls_approval_status_check'
      AND conrelid = 'ai_tool_calls'::regclass
  ) THEN
    ALTER TABLE ai_tool_calls
      ADD CONSTRAINT ai_tool_calls_approval_status_check
      CHECK (approval_status IN ('not_required', 'pending', 'approved', 'rejected', 'consumed', 'expired'));
  END IF;
END $$;

UPDATE ai_tool_calls
SET approval_status = 'pending',
    approval_expires_at = created_at + interval '15 minutes'
WHERE status = 'proposal_required'
  AND approval_status = 'not_required';

CREATE INDEX IF NOT EXISTS ai_tool_calls_pending_approval_idx
  ON ai_tool_calls (agency_id, location_id, approval_status, created_at DESC)
  WHERE approval_status IN ('pending', 'approved');

CREATE TABLE IF NOT EXISTS ai_voice_agents (
  agency_id uuid NOT NULL,
  location_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  system_prompt text NOT NULL DEFAULT '',
  provider text NOT NULL,
  model text NOT NULL,
  voice_id text NOT NULL DEFAULT 'alloy',
  language text NOT NULL DEFAULT 'en',
  channel text NOT NULL DEFAULT 'web'
    CHECK (channel IN ('web', 'phone', 'sip', 'whatsapp')),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'disabled')),
  enabled_features jsonb NOT NULL DEFAULT '{"transcription":true,"recording":false,"summaries":true}'::jsonb,
  handoff_policy jsonb NOT NULL DEFAULT '{"enabled":true,"target":"human_queue"}'::jsonb,
  allowed_tools jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, location_id, id),
  FOREIGN KEY (agency_id, location_id) REFERENCES locations(agency_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ai_voice_agents_workspace_idx
  ON ai_voice_agents (agency_id, location_id, status, updated_at DESC);

ALTER TABLE ai_voice_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_voice_agents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_voice_agents_tenant_scope ON ai_voice_agents;
CREATE POLICY ai_voice_agents_tenant_scope ON ai_voice_agents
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON ai_voice_agents TO operza_app;
    GRANT SELECT, UPDATE ON ai_tool_calls TO operza_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_worker') THEN
    GRANT SELECT, INSERT, UPDATE ON ai_voice_agents TO operza_worker;
    GRANT SELECT, UPDATE ON ai_tool_calls TO operza_worker;
  END IF;
END $$;

-- Persist post-call outcomes only when the voice session was consent-verified.
ALTER TABLE ai_voice_sessions
  ADD COLUMN IF NOT EXISTS transcript text,
  ADD COLUMN IF NOT EXISTS summary text,
  ADD COLUMN IF NOT EXISTS outcome text,
  ADD COLUMN IF NOT EXISTS handoff_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS handoff_target text,
  ADD COLUMN IF NOT EXISTS post_call_processed_at timestamptz;
