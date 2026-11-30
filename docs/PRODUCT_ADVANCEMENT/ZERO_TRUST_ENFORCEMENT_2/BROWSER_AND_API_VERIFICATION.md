# Browser and API Verification

## 1. Playwright Live Browser Verification
Executed headless Chromium against a live `@operza/api` + built `@operza/web` (`apps/web/dist`) server:
- Authenticated admin signup and navigation to `/settings` -> **Access Management** tab.
- Clicked **Grant Access** and verified policy creation (`ALLOW ... crm:contacts:read` visible in UI).
- Audited 8 routes (`/settings`, `/contacts`, `/opportunities`, `/tasks`, `/conversations`, `/workflows`, `/reporting`, `/portal`):
  - `policyVisible`: `true`
  - `routesChecked`: `8`
  - `overflowCount`: `0`
  - `pageErrorsCount`: `0`

## 2. Full-Stack API E2E Verification (`scripts/test-e2e.mjs`)
All **116** end-to-end system integration tests passed cleanly (`Command exited with code 0`).
