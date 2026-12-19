# Pipeline Blueprints Implementation Plan

> **For agentic workers:** Use the project's engineering test-driven-development skill and verify each task independently.

**Goal:** Add configurable stage transition requirements and probability-weighted forecasting to Operza's existing CRM pipelines.

**Architecture:** A pure platform-core rules module validates transition configuration and evaluates proposed stage changes. The existing pipeline repository persists the configuration; the existing opportunities route enforces it in both TenantTx/PostgreSQL and in-memory modes. The Opportunities UI edits stage rules and resolves blocked transitions.

**Tech Stack:** Node.js ESM, React 18, TypeScript, PostgreSQL JSONB, node:test, existing TenantTx repositories.

**Spec:** `docs/OPERZA_PIPELINE_BLUEPRINTS_DESIGN.md`

## Global constraints

- Preserve the canonical agency/location domain and existing CRM entities.
- No new workflow engine, task queue, provider, paid service or dependency.
- Forward-only migration; never edit applied migrations.
- Preserve legacy pipelines that do not have rules.
- A failed stage move must have no side effects.
- All behavior changes require tests; no tests may be removed to make the feature pass.

## Review focus

- Unknown field paths and prototype-polluting custom field names.
- Duplicate checklist IDs and excessive rule payloads.
- Unknown checklist completion IDs submitted by a caller.
- Destination pipeline/stage mismatch.
- Simultaneous custom value patch and stage change.
- A pipeline stage without rules (legacy compatibility).
- Cross-location reads of pipeline rule configuration.
- A blocked move must not dispatch the stage-change workflow/integration event.
- Evidence storage must remain bounded across repeated stage moves.
- Probability values outside 0–100 and invalid values.

## File map

- Create: `packages/platform-core/src/pipeline-blueprints.mjs` — pure rule validation and transition evaluation.
- Test: `packages/platform-core/test/pipeline-blueprints.test.mjs`.
- Modify: `packages/db/lib/pipelines-repository.mjs` — stage configuration persistence.
- Modify: `packages/db/test/pipelines-repository.test.mjs` — stage rules round trip and tenant isolation.
- Create: `packages/db/migrations/058_pipeline_blueprint_rules.sql`.
- Modify: `apps/api/routes/pipelines.mjs` — normalize rules in in-memory mode and return client errors for invalid rules.
- Modify: `apps/api/routes/opportunities.mjs` — enforce rules before mutations in both persistence paths.
- Modify: `apps/api/test/opportunities-api.test.mjs` — reject incomplete, accept complete, no side effects for failed move.
- Modify: `apps/web/src/pages/Opportunities.tsx` — blueprint editor, guided transition dialog and weighted forecast.
- Modify: `docs/OPERZA_IMPLEMENTATION_STATUS.md` and `docs/BUG_TRACKER.md` — record only what is actually implemented/verified.

## Task 1 — Specify rule contracts

1. Add tests for valid rules, invalid paths, caps, duplicate IDs, missing fields and checklist acknowledgements.
2. Run the focused platform-core test with Node's test runner and verify the expected RED failure.
3. Implement `normalizeTransitionRules(input)` and `evaluateStageTransition({ opportunity, transitionRules, completedChecklist })`.
4. Run the focused test and verify GREEN.

## Task 2 — Persist stage configuration

1. Add a repository test showing that stage `transitionRules` survive create, read, list and update.
2. Run the repository test and verify RED.
3. Add migration 058 and update repository stage normalization, INSERT/upsert and row mapping.
4. Update the repository's in-memory SQL adapter to model the new column.
5. Run `npm --workspace=@operza/db test`.

## Task 3 — Enforce transitions

1. Extend API tests with a configured pipeline. A request missing a required contact/checklist item must return 409, leave the stage unchanged and emit no workflow/Zapier event.
2. A second request supplying the required contact and checklist IDs must succeed and persist server-authored evidence.
3. Implement a shared evaluator in the route for both persistence modes; reject unknown stages only for persisted pipelines to maintain legacy behavior.
4. Run `npm --workspace=@operza/api test`.

## Task 4 — Deliver usable UI

1. Preserve existing Opportunities board and drag/drop behavior.
2. Add a Blueprint editor for stage probability, required fields and mandatory checklist.
3. Add a transition dialog for missing fields and checklist acknowledgements.
4. Calculate and show weighted open pipeline based on configured stage probabilities.
5. Run `npm --workspace=@operza/web run typecheck` and `npm --workspace=@operza/web run build`.

## Task 5 — Full verification and release notes

1. Run focused platform-core, db and API suites.
2. Run root `npm test`, `npm run typecheck` and `npm run build` if the environment can install/resolve dependencies.
3. Review migration forward-compatibility, API response codes, tenant isolation, and UI error flows.
4. Update status/bug tracker only with actual evidence, and report any blocked CI or database-backed checks.
