# Attack and Remediation Results

## 1. Stage 24 & Stage 25 Adversarial Verification
- **Stage 24 Live HTTP Adversarial Pentest (`@operza/platform-core`)**: Scenarios A–G, BOLA/IDOR, BFLA, BOPLA, XSS/CSRF/SSRF — **PASSED**.
- **Stage 25 Zero-Trust Routes (`packages/platform-core/test/security/stage25-zero-trust-routes.test.mjs`)**:
  - `read_only` user attempting `POST /api/crm/opportunities` and `POST /api/crm/tasks`: blocked with `403`.
  - `sales_rep` (`own` scope) attempting `GET/PUT/DELETE` on Owner A's opportunity or task: blocked with `403`.
  - `sales_rep` listing `/api/crm/opportunities`, `/api/crm/opportunities/pipeline-summary`, and `/api/crm/tasks`: Owner A's records excluded from lists and pipeline totals.
  - Admin agency grant (`module: 'crm', permission: '*', dataScope: 'agency'`) -> immediate visibility on next request without re-login.
  - Admin user exclusion (`userIds: [salesUser.id], module: 'crm', permission: '*'`) -> immediate revocation (`403` / filtered out) on next request.
- **API Key Scope Isolation (`apps/api/test/conversations-api.test.mjs`)**: Fixed `route-authz.mjs` so API keys with `['contacts:read']` no longer match `conversations:read` via `LEGACY_SCOPE_EQUIVALENTS['crm:read']`; strictly denied with `403`.
