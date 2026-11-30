# Related Record Authorization

## 1. Parent-Child & Cross-Entity Checks
When creating or mutating child records that reference parent CRM entities, routes verify that the actor has access to the parent entity within the same agency/location and under their active data-access policy:
- **Opportunities (`apps/api/routes/opportunities.mjs`)**: When `POST /api/crm/opportunities` specifies a `contactId`, the handler loads the contact and evaluates `evaluateDataAccess` before linking.
- **Tasks (`apps/api/routes/tasks.mjs`)**: When `POST /api/crm/tasks` specifies `contactId` or `opportunityId`, the handler verifies parent existence, tenant ownership, and actor access via `evaluateDataAccess`.

## 2. Anti-Spoofing (BOPLA)
Both `opportunities.mjs` and `tasks.mjs` strip client-supplied `agencyId`, `locationId`, and unauthorized `ownerId` fields on `POST`, forcing `agencyId` and `locationId` from the authenticated session context and `ownerId` from `actorId`.
