# Operza Growth Readiness Implementation Plan

> **For agentic workers:** Use the native execution flow in this session. Steps use checkbox syntax for tracking.

**Goal:** Stabilize the existing Operza Growth codebase and produce an evidence-backed readiness result without deployment or loss of local work.

**Architecture:** Keep the current Vite/React frontend, Node ESM API, workflow/platform packages, and PostgreSQL TenantTx/RLS architecture. Apply focused fixes within existing repository boundaries, with regression tests at API, repository, and migration layers.

**Tech Stack:** Node.js 20+, npm workspaces, React 18, TypeScript, Vite, Node test runner, PostgreSQL 16, PostgreSQL RLS.

**Spec:** `docs/superpowers/specs/2026-12-16-operza-growth-readiness.md`

## Global Constraints

- Preserve all pre-existing local modifications and ignored data.
- Do not deploy, publish, push, provision AWS resources, or incur costs.
- Do not report unrun checks as passing.
- Keep live provider behavior disabled unless credentials, consent, and provider verification already support it.
- Avoid dependency upgrades except compatible, confirmed security patches.

## Review Focus

- Missing agency/location actor context must deny access; context from the authenticated route must be propagated without widening tenant scope.
- A user-level own-scope grant must not expose another user's record.
- Policy writes must survive a second API process and read back from PostgreSQL.
- Task ownership columns and update parameter positions must agree across SQL, row mapping, and test doubles.
- The application role must be unable to mutate append-only audit records after every migration has run.

---

### Task 1: Capture pre-change evidence

**Files:** No source files. Preserve command output in the final report.

- [x] Record branch, starting commit, and initial dirty-file inventory.
- [x] Run build, typecheck, SEO checks, and package tests before implementation.
- [x] Record exact failure evidence for policy persistence, API scope regressions, workflow run filtering, task repository mapping, and audit-table grants.

### Task 2: Repair API actor context and access behavior

**Files:**
- Modify: `apps/api/routes/contacts.mjs`
- Modify: `apps/api/routes/opportunities.mjs`
- Modify: `apps/api/routes/tasks.mjs`
- Modify: `packages/platform-core/src/security/route-authz.mjs` only if route-level context normalization does not resolve the contract failures.
- Test: existing API tests for contacts, opportunities, and tasks; add focused security tests only where no test currently pins the result.

- [x] Reproduce same-tenant owner read/update denials and task status update denial with focused tests.
- [x] Normalize authenticated agency/location context at the route boundary while preserving explicit owner-only data scope.
- [x] Keep legacy unowned records denied unless an authorized policy explicitly grants scope.
- [x] Verify API contract tests and zero-trust policy tests.

### Task 3: Repair task repository and fixture contract

**Files:**
- Modify: `packages/db/lib/tasks-repository.mjs` only if the production SQL/row mapping is incorrect.
- Modify: `packages/db/test/forms-tasks-reviews-repositories.test.mjs` test double to match the new task ownership columns.

- [x] Confirm SQL parameter order against update semantics.
- [x] Update test double to model `owner_user_id`, `created_by`, and `team_id` consistently.
- [x] Verify create, complete, reopen, and completion timestamp transitions.

### Task 4: Make access-policy persistence authoritative

**Files:**
- Modify: `apps/api/routes/agency2.mjs`
- Modify: `packages/db/lib/agency-access-policies-repository.mjs`
- Test: `packages/platform-core/test/security/stage25-persistent-access-control.test.mjs`

- [x] Trace the successful grant response to its transaction and verify the committed row using an independent connection.
- [x] Fix the smallest confirmed cause without falling back to process-local state when PostgreSQL is configured.
- [x] Verify cross-process reads, revocation, expiry, and cross-tenant rejection.

### Task 5: Restore append-only audit-table permissions

**Files:**
- Create: `packages/db/migrations/057_restore_append_only_audit_permissions.sql`
- Test: `packages/db/test/least-privilege-rls.test.mjs`

- [x] Confirm the full migration sequence currently grants UPDATE/DELETE to `operza_app`.
- [x] Add a forward-only migration revoking UPDATE and DELETE while retaining required SELECT/INSERT privileges.
- [x] Run the table-matrix security test and migration sequence test.

### Task 6: Verify workflow execution listing

**Files:**
- Inspect: `apps/api/routes/workflows.mjs`, `packages/db/lib/workflows-repository.mjs`, TenantTx context resolution, and RLS policies.
- Modify only the source layer proven to omit a run.

- [x] Reproduce the location A1 count discrepancy.
- [x] Preserve same-agency location isolation and cross-agency isolation.
- [x] Verify the endpoint returns the expected two A1 executions and one A2 execution.

### Task 7: Complete quality/security checks

**Files:**
- Add or update: frontend ESLint flat config if the repository has no existing config.
- Update dependencies only for compatible fixes proven to address advisories.

- [x] Re-run package suites, build, typecheck, SEO, lint, dependency audit, and E2E checks; component suites and E2E pass after fixes.
- [x] Document skipped live-provider and unavailable external-service checks as unverified.

### Task 8: Product, SEO, and market review

**Files:** User-facing audit report under the configured `outputs` directory; source changes only after the public routes and product flows are reviewed.

- [x] Compare verified Operza capabilities with current official GoHighLevel, n8n, and HubSpot sources.
- [x] Run the public SEO, metadata, crawl-directive, sitemap, and internal-navigation checks.
- [ ] Review authenticated core workflows at desktop, tablet, and mobile sizes (not completed; only the public marketing homepage was inspected visually).
- [x] Improve the public homepage hierarchy and calls to action; verify at desktop, tablet, and mobile widths.

### Task 9: Documentation and final readiness review

**Files:** Update the smallest set of existing documentation files and create the required final audit report.

- [x] Document architecture, environment variable names, local setup, testing, migration, backup/restore, and deployment preparation in the README/report.
- [x] Re-run affected verification from a fresh isolated E2E store.
- [x] Report verified, failed, skipped, and unverified checks; current branch and commit; remaining defects; and a conditional readiness verdict.

## Execution Notes

- No source changes have been made as of plan creation.
- The initial build, frontend typecheck, and SEO audit passed. API, platform-core, and database suites have existing failures associated with the pre-existing dirty worktree; the exact failing assertions must be kept separate from any later implementation results.
- The user has explicitly requested autonomous execution within the listed reversible local-code boundaries; deployment, push, external accounts, and paid services remain excluded.
- A first full `npm test` run stopped at the public form lead assertion. The public form, ownership, and workflow task fixes were applied; the final 116-scenario end-to-end suite then passed separately. Component suites, SEO, builds, and typecheck also passed separately.
- Visual browser review covered the public marketing homepage only. The authenticated application still needs a hands-on responsive and accessibility review.
- The end-to-end runner originally deleted the fixed ignored `apps/api/data/test_store.json`; it now uses a unique temporary file and cleans up only its own file. The original contents were already replaced by earlier test runs and were not backed up.
