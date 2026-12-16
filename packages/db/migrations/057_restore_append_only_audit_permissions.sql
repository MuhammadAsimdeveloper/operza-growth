-- Restore the append-only audit boundary after migration 052's broad grant.
-- Application requests may append and read audit events, but cannot rewrite or delete them.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_app') THEN
    REVOKE UPDATE, DELETE ON agency_audit_events FROM operza_app;
    GRANT SELECT, INSERT ON agency_audit_events TO operza_app;
  END IF;
END $$;
