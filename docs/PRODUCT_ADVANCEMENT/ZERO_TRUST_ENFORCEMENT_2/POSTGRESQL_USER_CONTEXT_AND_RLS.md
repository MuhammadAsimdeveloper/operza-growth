# PostgreSQL User Context and Row-Level Security (RLS)

## 1. `runInTenantTx` & `FORCE ROW LEVEL SECURITY`
All database-backed routes wrap queries inside `runInTenantTx(pgPool, { agencyId, locationId, actorId, userRole })`, which sets session-local transaction GUCs (`app.agency_id`, `app.location_id`, `app.user_id`, `app.user_role`) on the non-superuser `operza_app` / `operza_worker` role.

## 2. Verified RLS Suites (`@operza/platform-core`)
All PostgreSQL RLS integration suites passed against live PostgreSQL:
- `Database Security: operza_app role is constrained to tenant scope under FORCE RLS`
- `Database Security: Missing tenant context fails closed under RLS`
- `Database Security: Cross-tenant access is strictly denied under FORCE RLS`
- `Agency Governance 2.0: PostgreSQL Migration 052, FORCE RLS, Locations, Invitations, Custom Roles & Offboarding`
- `Stage 24 PostgreSQL Migration 055 & FORCE RLS: agency_access_policies & agency_teams isolated under operza_app`
- `Stage 18 PostgreSQL RLS & Perf: all agency-owned tables enforce FORCE RLS`
