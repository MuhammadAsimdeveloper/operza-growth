# Zero-Trust Enforcement Architecture Audit (Stage 25)

## 1. Executive Summary
Stage 25 completes the transition from Stage 24's centralized policy engine (`packages/platform-core/src/security/route-authz.mjs`) to full-platform zero-trust enforcement across all 31 API route modules in `apps/api/routes/*.mjs`.

Every authenticated endpoint now resolves permissions and data-access policies authoritatively through `checkActorPermission`, `evaluateDataAccess`, and `filterRecordsByAccessPolicy`, eliminating all legacy cookie-session bypasses (`if (!actor || !actor.apiKey) return true;`) and enforcing record-level ownership on legacy v1 CRM routes.

## 2. Core Authorization Layers
1. **Session & Tenant Context Resolution**: Every authenticated request resolves `actor`, `agency`, `activeLocation`, and `membership` from PostgreSQL before routing.
2. **Permission & Scope Gate (`checkActorPermission`)**: Evaluates API key scopes (without `LEGACY_SCOPE_EQUIVALENTS` expansion when `actor.apiKey` is present) or cookie-session RBAC roles (`BUILTIN_ROLE_TEMPLATES` + custom roles). Fails closed (`403`) if `actor` is missing, inactive, or lacks the required permission.
3. **Zero-Trust Data Access Scope (`evaluateDataAccess` / `filterRecordsByAccessPolicy`)**: Enforces `own`, `assigned`, `team`, `location`, `agency`, and `none` scopes, explicit individual user exclusions, and policy expiration timestamps.
4. **PostgreSQL Row-Level Security (`runInTenantTx`)**: Binds `app.agency_id`, `app.location_id`, `app.user_id`, and `app.user_role` inside `operza_app` / `operza_worker` transactions under `FORCE ROW LEVEL SECURITY`.
5. **Automated CI Coverage Gate (`scripts/security-coverage-gate.mjs`)**: Verifies 31/31 route modules are classified and 0 cookie-session bypasses exist.
