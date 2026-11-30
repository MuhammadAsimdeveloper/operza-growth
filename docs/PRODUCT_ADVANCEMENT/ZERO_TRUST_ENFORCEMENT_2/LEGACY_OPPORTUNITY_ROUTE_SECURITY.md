# Legacy Opportunity Route Security (`apps/api/routes/opportunities.mjs`)

## 1. Vulnerabilities Remediated
Prior to Stage 25, `apps/api/routes/opportunities.mjs` lacked `checkActorPermission` and record-level ownership filtering, allowing any authenticated user in the agency to read, update, delete, or aggregate all opportunities regardless of `own` / `assigned` / `team` / `read_only` restrictions.

## 2. Stage 25 Controls Implemented
- **RBAC Permission Gate**: All endpoints (`pipeline-summary`, `GET` list, `GET/:id`, `POST`, `PUT/:id`, `DELETE/:id`) enforce `checkActorPermission`. `read_only` users receive `403` on all write operations.
- **List & Aggregation Filtering**: `GET /api/crm/opportunities` and `GET /api/crm/opportunities/pipeline-summary` filter records via `filterRecordsByAccessPolicy(rows, actor, 'crm', 'opportunities:read', ...)` before returning results or computing pipeline stage totals/counts.
- **Detail / Update / Delete IDOR Protection**: `GET/:id`, `PUT/:id`, and `DELETE/:id` evaluate `evaluateDataAccess` against the target opportunity's `ownerId`/`assignedTo`/`locationId` and return `403` when denied.
- **Owner Stamping & BOPLA**: `POST` stamps `ownerId = actorId` and strips client-supplied `agencyId`/`locationId`/`ownerId` overrides unless authorized.
- **Parent Contact Authorization**: Creating an opportunity linked to `contactId` verifies access to the parent contact.

## 3. Verification
Verified in `packages/platform-core/test/security/stage25-zero-trust-routes.test.mjs` and `apps/api/test/opportunities-api.test.mjs`.
