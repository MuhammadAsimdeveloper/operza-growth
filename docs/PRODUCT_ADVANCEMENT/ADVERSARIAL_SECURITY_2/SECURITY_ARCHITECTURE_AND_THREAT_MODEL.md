# Security Architecture & Threat Model (OWASP ASVS 5.0 L2 / API Top 10)

- **Baseline Commit:** `6b5d265` (Stage 23) on `feat/operza-agency-launch-readiness`
- **Architecture Layers:**
  1. **Edge & Transport:** Cookie sessions (`HttpOnly`, `SameSite=Lax`, `Secure` in prod), CSRF double-submit (`operza_csrf` + `x-operza-csrf`), `authRateLimiter` (`DISTRIBUTED_RATE_LIMIT_STRICT=true` in staging/prod).
  2. **API & Zero-Trust Policy Engine (`route-authz.mjs`):** Separates **permission** (`contacts:read`) from **data scope** (`own`, `assigned`, `team`, `location`, `agency`, `none`) with default-deny, explicit user exclusions, expiry, and `TenantTx`.
  3. **Database Layer (`001`–`055`):** PostgreSQL `FORCE ROW LEVEL SECURITY` across all tenant tables (`operza_app` & `operza_worker` with `NOSUPERUSER, NOBYPASSRLS`).
- **Primary Threat Vectors:** Cross-tenant IDOR/BOLA, horizontal user-to-user IDOR (`sales_agent` A1 -> A2), BFLA (read-only/support calling CRM write/export/finance), BOPLA (mass-assigning `agencyId`/`ownerUserId`), privilege escalation via Access Management, CSRF, XSS, SSRF, and malware uploads.
