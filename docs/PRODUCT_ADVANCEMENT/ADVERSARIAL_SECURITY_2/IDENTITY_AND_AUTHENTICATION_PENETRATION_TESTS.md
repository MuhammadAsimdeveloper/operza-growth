# Identity & Authentication Penetration Tests

- **CSRF Enforcement:** `POST /api/crm/contacts` with valid session cookie but missing `x-operza-csrf` header -> **HTTP `403`** (verified in `stage24-zero-trust-adversarial.test.mjs`).
- **Session & Membership Revocation:** Offboarding a member via `POST /api/agency/v2/access-management/revoke` sets `membership.status = 'revoked'` and stamps `revokedAt` on all active sessions; `evaluateDataAccess` denies `USER_INACTIVE` / `MEMBERSHIP_INACTIVE`.
- **PostgreSQL Auth Authority (`@operza/api` 18 scenarios):** Verified cold login, concurrent OTP single-success, revoked session rejection, inactive user (`401`), suspended agency (`403`), and unauthorized `x-operza-location` (`403`).
