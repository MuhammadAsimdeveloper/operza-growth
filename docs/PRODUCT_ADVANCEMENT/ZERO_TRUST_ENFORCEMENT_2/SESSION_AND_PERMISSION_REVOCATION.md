# Session and Permission Revocation

## 1. Authoritative PostgreSQL Session Resolution
`@operza/api` (`PostgreSQL-Authoritative Authentication & Session Resolution Regression Suite`, 18 scenarios) verifies that:
- Revoked sessions in PostgreSQL are rejected immediately even if previously cached (`Scenario 12`).
- Revoked users (`401 USER_INACTIVE`), revoked memberships (`403 NO_ACTIVE_MEMBERSHIP`), suspended agencies (`403 AGENCY_INACTIVE`), and inactive locations (`403 NO_ACTIVE_LOCATIONS`) fail closed immediately.

## 2. Dynamic Policy & Exclusion Revocation
Because `agency_access_policies` and role/exclusion checks are evaluated per-request via `route-authz.mjs`, revoking a policy or adding a user exclusion takes effect on the **next HTTP request** without requiring logout or token rotation (verified in `stage25-zero-trust-routes.test.mjs`).
