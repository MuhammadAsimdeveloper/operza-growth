-- Pipeline Blueprints: stage-specific transition requirements.
-- Existing rows keep an empty rules object and therefore retain legacy behaviour.
ALTER TABLE pipeline_stages
  ADD COLUMN IF NOT EXISTS transition_rules jsonb NOT NULL
  DEFAULT '{"requiredFields":[],"checklist":[]}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pipeline_stages_transition_rules_object'
      AND conrelid = 'pipeline_stages'::regclass
  ) THEN
    ALTER TABLE pipeline_stages
      ADD CONSTRAINT pipeline_stages_transition_rules_object
      CHECK (jsonb_typeof(transition_rules) = 'object');
  END IF;
END $$;
