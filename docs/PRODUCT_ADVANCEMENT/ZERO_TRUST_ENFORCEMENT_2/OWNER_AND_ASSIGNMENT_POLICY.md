# Owner and Assignment Policy Model

## 1. Scope Hierarchy
`packages/platform-core/src/security/route-authz.mjs` defines six ordered access scopes (`ACCESS_SCOPES`):
- `none` (rank 0) — explicit denial
- `own` (rank 1) — record `ownerId === actorId` (or `createdBy === actorId`)
- `assigned` (rank 2) — `own` plus `assignedTo === actorId`
- `team` (rank 3) — `assigned` plus records owned/assigned to members of the same `agency_teams`
- `location` (rank 4) — all records in the actor's active location
- `agency` (rank 5) — all records in the actor's agency

## 2. Default Role Baselines & Legacy Unowned Records
- `owner` and `admin` roles hold agency-wide administrative scope.
- `sales_rep` and restricted roles default to `own` / `assigned` scope for CRM records unless explicitly broadened by an admin grant.
- Legacy records without `ownerId` or `assignedTo` are restricted from `own`-scoped users unless an agency/location grant applies.
