# RBAC & Privilege Escalation Results

- **Findings Discovered & Fixed in Stage 24:**
  - **F-24-01 (High — BFLA in `contacts.mjs`):** `POST /api/crm/contacts/bulk-tag`, `import`, `export-csv`, `merge`, `GET/POST/PUT/DELETE /api/crm/contacts` lacked `checkActorPermission` and user-level ownership enforcement. **Fixed** via `requirePerm(...)` and `evaluateDataAccess` / `filterRecordsByAccessPolicy`.
- **Privilege Escalation Attacks Tested (`stage24-zero-trust-adversarial.test.mjs`):**
  - `location_manager` / non-admin calling `POST /api/agency/v2/access-management/grants` -> `403 FORBIDDEN`.
  - Granting `platform:admin` or `isPlatformAdmin: true` -> `400/403`.
  - Invalid `dataScope` (`super_god_mode`) -> `400 INVALID_DATA_SCOPE`.
  - Offboarding agency `owner` -> `403 OWNER_PROTECTION`.
