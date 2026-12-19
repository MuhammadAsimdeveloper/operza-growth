# Operza Security-First Remediation Implementation Plan

> **For agentic workers:** Use the native execution approach in this session. Steps use checkbox syntax for tracking.

**Goal:** Close the API-key privilege-escalation and webhook SSRF/secret-disclosure paths while preserving the current Operza architecture and user-facing workflows.

**Architecture:** Extract the security decisions into a focused API helper module, then wire the existing monolithic API server and Developer Hub UI to that contract. Reuse Operza's SSRF URL/DNS validation, but pin the actual HTTPS connection to the validated address and disable redirects.

**Tech Stack:** Node.js ESM, built-in `node:test`, `node:https`, React 18, TypeScript, GitHub Actions.

**Spec:** `docs/security/OPERZA_SECURITY_FIRST_REMEDIATION.md`

## Global Constraints

- Keep all changes on `fix/operza-security-first-remediation-2026-12-19`.
- Never push directly to `main` and never deploy.
- Preserve the existing agency/location tenant model and session authentication.
- No new runtime dependency; use Node built-ins and existing SSRF utilities.
- Tests must be hermetic and must not send external requests.
- Do not claim test success without a completed runner result.

## Review Focus

1. API-key actor attempts to manage API keys or webhooks → must be denied.
2. Unknown/wildcard scopes or unscoped API paths → must be denied.
3. Webhook targets containing HTTP, userinfo, private IPs, reserved hosts or DNS answers in private ranges → must be rejected.
4. DNS validation followed by rebinding or HTTP redirects → connection must remain pinned to a validated public address and redirects must not be followed.
5. Webhook list serialization → must never return the signing secret.

---

### Task 1: Security contract and regression tests

**Files:**
- Create: `apps/api/test/developer-security.test.mjs`
- Test: `node --test apps/api/test/developer-security.test.mjs`

**Interfaces:**
- Expected helper exports: `normalizeApiKeyScopes`, `hasApiKeyScope`, `getApiKeyScopeRequirement`, `canManageDeveloperHub`, `toPublicWebhookSubscription`, `validateWebhookTarget`, `postSafeWebhookJson`.

- [ ] Write tests for exact scope grants, wildcard/unknown scope rejection, owner/admin-only Developer Hub access, default-deny route classification and secret redaction.
- [ ] Write SSRF tests for HTTPS-only URL validation, private/reserved hostname rejection, DNS answers resolving to private IPs, connection pinning and redirect non-following using injected fakes.
- [ ] Commit tests before production implementation and confirm CI reports the expected missing-export/import failure.

### Task 2: API-key authorisation hardening

**Files:**
- Create: `apps/api/lib/developer-security.mjs`
- Modify: `apps/api/server.mjs`
- Modify: `apps/web/src/pages/Developers.tsx`

- [ ] Implement the canonical scope allowlist and exact scope checks.
- [ ] Require an active non-API-key owner/admin actor on all `/api/developers/*` management endpoints.
- [ ] Replace selected-only checks with a route scope contract that denies unclassified `/api/*` routes by default and delegates Zapier routes to the existing Zapier authorization layer.
- [ ] Validate API-key scopes before persistence and align the Developer Hub scope options with supported names.
- [ ] Run the targeted API-key tests and existing Zapier authorization tests.

### Task 3: Safe webhook egress and secret projection

**Files:**
- Modify: `apps/api/lib/developer-security.mjs`
- Modify: `apps/api/server.mjs`
- Modify: `apps/web/src/pages/Developers.tsx`

- [ ] Add a pinned HTTPS JSON transport using the existing SSRF URL/DNS validators, TLS hostname verification, bounded timeout, and no redirects.
- [ ] Route Developer Hub webhook pings and workflow Zapier webhook actions through the safe transport.
- [ ] Reject unsafe webhook destinations before saving them.
- [ ] Return only a public webhook projection from list endpoints; return the generated signing secret only once in the create response.
- [ ] Make the UI's webhook secret field optional and display it only for the one-time creation response.
- [ ] Run targeted SSRF, webhook and workflow regression tests.

### Task 4: CI and documentation accuracy

**Files:**
- Modify: `README.md`
- Modify: `.github/workflows/ci.yml`
- Modify: relevant test assertions if the security contract changes expected test-mode webhook behaviour.

- [ ] Align the README E2E badge with the actual numbered suite.
- [ ] Correct the React build label to match the locked package version.
- [ ] Ensure CI includes the new API security test file through the existing API test glob or an explicit focused step.
- [ ] Run API/platform-core unit tests, frontend typecheck/build, SEO and E2E checks.

### Task 5: Review and pull request

- [ ] Review the branch diff for accidental unrelated changes, secrets, unsafe outbound paths and tenancy regressions.
- [ ] Inspect GitHub Actions results and record any failures accurately.
- [ ] Open a pull request targeting `feat/operza-agency-launch-readiness`, not `main`.
- [ ] Do not merge or deploy.
