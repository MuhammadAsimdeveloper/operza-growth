# Stage 24 Testing & Verification Evidence

| Suite / Check | Result | Notes |
| --- | --- | --- |
| `packages/platform-core/test/security/stage24-zero-trust-adversarial.test.mjs` | **3/3 pass** | Zero-Trust Policy Engine, Live HTTP Pentest (Scenarios A–G, BOLA/IDOR, BFLA, BOPLA, CSRF, SSRF, ClamAV/Redis fail-closed), Migration 055 `FORCE RLS` under `operza_app`. |
| `npm --workspace=@operza/platform-core test` | **221 pass, 0 fail, 1 skip** | Includes Stage 18 hardening + Stage 24 security suite (1 pre-existing live-provider skip). |
| `npm --workspace=@operza/workflow-engine test` | **86 pass, 0 fail** | |
| `npm --workspace=@operza/action-governance test` | **6 pass, 0 fail** | |
| `node --test packages/ui/test/ui.test.mjs` | **1 pass, 0 fail** | |
| `node scripts/test-e2e.mjs` | **116/116 pass** | Full E2E suite after Zero-Trust `contacts.mjs` & `agency2.mjs` changes. |
| `@operza/web` `typecheck` & `build` | **PASS** | `tsc -b --noEmit` + Vite build (`12` prerendered routes). |
| `stage24_playwright.mjs` | **PASS** | Access Management UI grant + policy persistence + 6-route overflow/error check (`0` overflows, `0` page errors). |
