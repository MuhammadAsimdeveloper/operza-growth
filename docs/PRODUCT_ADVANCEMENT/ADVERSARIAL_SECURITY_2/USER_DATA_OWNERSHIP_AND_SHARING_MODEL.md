# User Data Ownership & Sharing Model

Implemented in `packages/platform-core/src/security/route-authz.mjs` (`POLICY_VERSION = '2026.24.0'`) and `packages/db/migrations/055_zero_trust_access_policies.sql`:

- **Scopes (`ACCESS_SCOPES`):** `own`, `assigned`, `team`, `location`, `agency`, `none`.
- **Precedence:** Cross-tenant boundary -> Location boundary -> Explicit user exclusion (`DENY` overrides `all_active_users`) -> Role + unexpired `allow` grants -> Resource ownership (`ownerUserId` / `createdBy` / `assignedTo` / `teamId`).
- **Legacy Unowned Records:** Records lacking `ownerUserId`, `createdBy`, `assignedTo`, and `teamId` are **denied** (`UNOWNED_LEGACY_RECORD_RESTRICTED`) for `own`/`assigned` users rather than silently exposed agency-wide.
