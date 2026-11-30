# Admin Access Management (API & UI)

- **API (`apps/api/routes/agency2.mjs`):** `/api/agency/v2/access-management/overview`, `/grants`, `/exclusions`, `/revoke`, `/preview`.
- **UI (`apps/web/src/components/AgencyGovernance2Panel.tsx`):** `Access Management` tab with real-time overview counters, Grant Access form (module, permission, scope, target user or all active members), Policy list with instant `Revoke`, and server-computed `Access Preview`.
- **Mandatory Scenarios A–G:** All 7 scenarios verified in `stage24-zero-trust-adversarial.test.mjs` and Playwright (`s24_access_management.png`).
