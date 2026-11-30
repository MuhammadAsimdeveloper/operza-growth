# Legacy Task Route Security (`apps/api/routes/tasks.mjs`)

## 1. Vulnerabilities Remediated
Prior to Stage 25, `apps/api/routes/tasks.mjs` contained an inline `checkScope` function that returned `true` for all cookie-session actors (`if (!actor || !actor.apiKey) return true;`) and performed no record-level ownership checks on task lists, details, updates, or deletions.

## 2. Stage 25 Controls Implemented
- **RBAC Enforcement**: Replaced the inline `checkScope` bypass with `checkActorPermission` from `packages/platform-core/src/security/route-authz.mjs`.
- **Record-Level Ownership**:
  - `GET /api/crm/tasks` filters returned tasks using `filterRecordsByAccessPolicy` (`module: 'crm'`).
  - `GET /api/crm/tasks/:id`, `PUT`/`PATCH /api/crm/tasks/:id`, and `DELETE /api/crm/tasks/:id` enforce `evaluateDataAccess` and return `403` for unauthorized records.
- **Creation Hardening**: `POST /api/crm/tasks` stamps `ownerId = actorId`, strips tenant/owner spoofing fields, and verifies access to linked `contactId` / `opportunityId` parent records.

## 3. Verification
Verified in `packages/platform-core/test/security/stage25-zero-trust-routes.test.mjs` (Sales user `own` isolation, Owner isolation, `read_only` write denial).
