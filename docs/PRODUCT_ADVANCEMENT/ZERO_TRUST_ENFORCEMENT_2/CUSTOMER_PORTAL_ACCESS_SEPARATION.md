# Customer Portal Access Separation

## 1. Separate Portal Identity Boundary (`apps/api/routes/portal2.mjs`)
Customer portal endpoints (`/portal`, `/api/portal/*`) authenticate portal contacts separately from agency staff sessions (`auth.mjs`) and never grant agency RBAC roles or internal CRM access.

## 2. Verification
- `scripts/security-coverage-gate.mjs` classifies `portal2.mjs` explicitly under `authAndPublic`.
- Playwright browser verification confirmed `/portal` renders with `0` page errors and `0` layout overflows.
