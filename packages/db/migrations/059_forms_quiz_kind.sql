-- Migration 059: Persist form, survey and scored-quiz identity.
ALTER TABLE forms
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'form';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'forms_kind_check'
      AND conrelid = 'forms'::regclass
  ) THEN
    ALTER TABLE forms
      ADD CONSTRAINT forms_kind_check
      CHECK (kind IN ('form', 'survey', 'quiz'));
  END IF;
END $$;
