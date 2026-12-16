# Zero-Trust Enforcement Architecture Audit (Stage 25 — 2.1 Repair)

## 1. Confirmed Source-Code Findings (Preflight)

### 1.1 Canonical Access Policy Persistence Gap (`apps/api/routes/agency2.mjs`)
- **Finding**: Migration `055_zero_trust_access_policies.sql` created `agency_teams`, `agency_team_members`, and `agency_access_policies` with `FORCE ROW LEVEL SECURITY`, but `apps/api/routes/agency2.mjs` (`/access-management/overview`, `/grants`, `/exclusions`, `/revoke`, `/preview`) read/wrote `state.accessPolicies` and called `saveState()` instead of PostgreSQL `agency_access_policies` via `runInTenantTx`.
- **Impact**: Policies were not persisted in the RLS-protected relational table, lacked transactional concurrency/uniqueness protection, and did not survive across independent API instances connected to PostgreSQL.

### 1.2 Zero-Trust Policy Engine Gaps (`packages/platform-core/src/security/route-authz.mjs`)
- **Missing Agency Context**: `evaluateDataAccess` checked `(!p.agencyId || !actorAgencyId || p.agencyId === actorAgencyId)`, allowing policies to match even when `actorAgencyId` was absent.
- **Location Enforcement Gap**: `evaluateDataAccess` skipped location validation when `actor.locations` was missing or empty (`Array.isArray(actor.locations) && actor.locations.length > 0`).
- **Admin Permission vs. Data Scope Conflation**: `evaluateDataAccess` assigned `effectiveScope = 'agency'` to `owner` and `admin` roles automatically, exposing private customer records without an explicit data-sharing grant.
- **Invalid Policy Expiry**: `isPolicyActive` only rejected `Number.isNaN(expMs)` silently as active (`if (!Number.isNaN(expMs) && expMs <= nowMs) return false`), meaning malformed `expiresAt` strings were treated as indefinitely active.

### 1.3 Agency Access Management Authorization Gaps (`apps/api/routes/agency2.mjs`)
- Missing server-side grantable-permission matrix (an admin could grant `*` or permissions beyond their authority).
- Missing validation for `locationIds` belonging to the agency, `teamId` belonging to the agency, module-to-permission membership, future-dated expiry, duplicate user IDs, and strict `targetType` allowlist (`user`, `all_active_users`, `team`).

### 1.4 Contacts Subroute Gaps (`apps/api/routes/contacts.mjs`)
- `POST /api/crm/contacts/bulk-tag`: Mutated contacts without evaluating per-record `evaluateDataAccess`.
- `POST /api/crm/contacts/merge`: Merged `primaryId` and `mergeIds` without evaluating ownership/access on primary, secondaries, or linked opportunities/tasks/conversations.
- `GET /api/crm/contacts`: Applied `filterRecordsByAccessPolicy` **after** `contactsRepo.list` pagination, leaking `total` counts or producing underfilled pages.
- `GET/POST /api/crm/contacts/export-csv`: Fetched up to `10,000` records before filtering.
- `POST /api/crm/contacts/import`: Did not stamp trusted `ownerUserId` and `createdBy` on imported contacts.

### 1.5 Tasks Schema & Route Ownership (`035_forms_tasks_reviews.sql`, `apps/api/routes/tasks.mjs`, `packages/db/lib/tasks-repository.mjs`)
- `tasks` table in migration 035 had `assigned_to text`, but lacked `owner_user_id`, `created_by`, and `team_id` columns.

### 1.6 Migration 055 Structural Integrity (`packages/db/migrations/055_zero_trust_access_policies.sql`)
- `agency_team_members` referenced `agency_teams(id)` independently of `agency_id`, lacking a composite `(agency_id, team_id)` foreign key to prevent cross-agency team references at the DB constraint layer.
- `agency_teams.location_id` lacked a composite `(agency_id, location_id)` foreign key to `locations(agency_id, id)`.

### 1.7 Stage 23 CI Workflow Gaps (`.github/workflows/infra-validation.yml`)
- Hardcoded stale `001-054` labels instead of validating the complete migration sequence dynamically.
- ClamAV EICAR step treated any non-zero `clamdscan` exit code as malware detection rather than checking readiness and `FOUND` output (exit `1` vs exit `2` connection/daemon error).

## 2. Runtime Verification Scope
All repaired controls will be verified against live PostgreSQL (`operza_app`, `operza_worker`, `FORCE ROW LEVEL SECURITY`), multi-instance API restarts, HTTP adversarial matrix (Scenarios A–L), full workspace regressions, and multi-user Playwright verification.
