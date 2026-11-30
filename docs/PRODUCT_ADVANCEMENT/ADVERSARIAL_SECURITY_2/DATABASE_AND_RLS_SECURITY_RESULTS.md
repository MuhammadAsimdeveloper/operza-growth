# Database & RLS Security Results

- **Migration `055_zero_trust_access_policies.sql`:** Added `agency_teams`, `agency_team_members`, and `agency_access_policies` with `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, tenant isolation policies, and `operza_app`/`operza_worker` grants.
- **Verification (`stage24-zero-trust-adversarial.test.mjs`):**
  - Applied migrations `001`–`055` against `IsolatedTestPostgres`.
  - Confirmed `relrowsecurity = true` and `relforcerowsecurity = true` on all 3 new tables.
  - Confirmed Agency B querying `agency_access_policies` as `operza_app` (`NOSUPERUSER, NOBYPASSRLS`) receives **`0` rows** even on an unscoped `SELECT id FROM agency_access_policies`.
