# Operza GHL + n8n Feature Parity Implementation Plan

> **For agentic workers:** Implement this plan task-by-task using test-first changes and small commits. Do not merge this branch or change `main`.

**Goal:** Extend Operza's existing modules across AI agents, voice/conversation AI, content builders, quizzes/events, marketing infrastructure, and agency operations without replacing existing application features.

**Architecture:** Preserve the existing agency/location tenant model, authenticated route dispatch, `runInTenantTx` repositories, PostgreSQL RLS, React route/page structure, provider gateway, bounded agent runtime, workflow engine, site editor, media library, and reporting stack. Add behavior at the narrowest existing seam; use explicit provider adapters and fail-closed states where an external account, credential, or durable backend is absent. No mock adapter may be presented as a live production connection.

**Tech Stack:** Node.js ESM, Node built-in test runner, PostgreSQL migrations and RLS, existing React + TypeScript + Vite frontend, existing workflow and AI platform-core packages. No new paid runtime dependency.

**Spec:** `docs/product/ghl-course-gap-analysis.md`, `docs/product/ghl-n8n-video-research.md`, and the six workstreams supplied by the product owner on 17 December 2026.

## Global Constraints

- Work only on `feat/ghl-course-feature-parity`; never write to `main` or merge PR #3.
- Preserve agency/location isolation and use authenticated tenant context for every private read/write.
- Persist production configuration, run history, approvals, event payments, and media metadata in PostgreSQL with RLS.
- Do not expose provider secrets in API responses, browser state, logs, exports, or error messages.
- AI tools remain allowlisted, bounded, permission-checked, idempotent, and approval-gated for sensitive actions.
- External publishing, telephony, email delivery, and object storage are unavailable until real provider credentials and callback configuration exist.
- Use the repository's Node test commands: focused `node --test <file>`, then workspace tests and root `npm test` when the execution environment is available.
- Do not report tests as passing unless a test command actually ran successfully.

## Review Focus

- Cross-tenant identifiers in imports, run-detail routes, event checkout callbacks, and object-storage keys must never grant access across tenants.
- Provider credentials or API keys without executable adapters must not be shown as production-ready.
- Invalid quiz categories, overlapping result tiers, or malformed percentages must fail validation rather than silently selecting a result.
- Duplicate event/payment webhooks and repeated registrations must be idempotent.
- External actions must remain pending approval until server-verified evidence is received.
- Missing provider credentials or PostgreSQL must produce explicit unavailable states, not pretend success.

---

### Task 1: AI Agent Studio lifecycle

**Files:**
- Modify: `apps/api/routes/ai2.mjs`
- Modify: `packages/db/lib/ai-2-repository.mjs`
- Create: migration `061_ai_agent_versions_and_approval_details.sql`
- Create or modify: AI agent export/import validation in `packages/platform-core/src/ai/`
- Modify: `apps/web/src/components/AiStudio2Panel.tsx`
- Test: `apps/api/test/ai2-route-wiring.test.mjs` and new platform-core tests

**Deliverable:** Agent configuration version snapshots, validated tenant-safe JSON export/import, run-detail endpoint with tool/cost/error trace, and explicit pending-approval visibility. Import must strip identity and tenant fields, validate provider/model/tool IDs against current server registries, and create a new workspace-owned agent rather than restoring an external ID.

### Task 2: Voice and Conversation AI

**Files:**
- Extend: `packages/platform-core/src/ai/voice-streaming.mjs`
- Extend: `apps/api/routes/conversations.mjs` and the existing AI route boundary
- Extend: existing conversation UI and AI Studio navigation
- Test: voice session lifecycle, provider capability gating, handoff and post-call event handling

**Deliverable:** Persisted voice-agent configuration, channel/provider capability checks, simulation tests, call-routing policy, operator handoff, transcript/summary extraction and workflow event emission. Live PSTN/SMS/WhatsApp transport is only enabled for configured, verified provider adapters.

### Task 3: Content AI and builders

**Files:**
- Extend: `apps/api/routes/sites2.mjs` and `apps/api/routes/workflows2.mjs`
- Create: `packages/platform-core/src/ai/content-drafts.mjs`
- Extend: existing `VisualPageBuilder` and workflow canvas
- Test: schema validation, safe draft generation, invalid node rejection, no auto-publish

**Deliverable:** Provider-backed structured drafts for page sections/copy and workflow graphs; generation is saved as an editable draft, passed through the existing site/workflow validators, and never auto-published or executed.

### Task 4: Forms and Events

**Files:**
- Extend: `packages/platform-core/src/forms-scoring.mjs`
- Extend: `apps/api/routes/forms.mjs`, `apps/api/routes/events.mjs`, `packages/db/lib/events-repository.mjs`
- Add migrations only for missing durable fields/tables
- Extend existing Forms and Events UI
- Test: category scoring, tier boundaries/configuration, registration/payment/check-in lifecycle and webhook idempotency

**Deliverable:** Server-authoritative category breakdowns and result tiers; ticket checkout intents, confirmed payment transitions, attendee self-service cancellation and event lifecycle updates. Paid registration must remain pending until verified payment confirmation.

### Task 5: Marketing infrastructure

**Files:**
- Extend: `apps/api/routes/engagement2.mjs` or the existing social/email route boundaries
- Extend: existing provider adapter registry and `apps/web/src/pages/Social.tsx`
- Extend: `apps/web/src/pages/MediaLibrary.tsx`
- Create migrations for publish jobs, email delivery events, and storage metadata where absent
- Test: OAuth state/tenant binding, publish idempotency, signature verification, bounce/complaint suppression, and object-key isolation

**Deliverable:** Adapter-backed publishing queue, authenticated provider webhooks and delivery-event ledger, DNS/domain-authentication status checks, and a storage abstraction with tenant-scoped object keys. Do not report posts sent or email delivered without provider receipts.

### Task 6: Agency operations

**Files:**
- Extend: existing agency onboarding, `apps/api/routes/analytics2.mjs`, AI governance routes and repositories
- Extend: `apps/web/src/pages/Reporting.tsx`, `PlanUsage.tsx` and onboarding UI
- Add migrations only where the canonical schema lacks required durable state
- Test: onboarding idempotency, report scope, agency/location/user usage attribution, plan entitlements, model access and RBAC

**Deliverable:** Resumable onboarding checkpoints, report schedules/exports, accurate AI spend attribution, effective agency budgets/alerts and role-aware provider/model controls.

---

## Execution Order

1. Complete Task 1 lifecycle gaps first because the runtime, provider readiness, and approval ledger underpin the other AI workflows.
2. Complete Task 4 scoring and paid-ticket state transitions using the existing event/payment boundaries.
3. Complete Task 2 voice and conversation state orchestration, leaving transport adapters gated on configured providers.
4. Complete Task 3 validated draft generation and editor integration.
5. Complete Task 5 marketing adapters, delivery event processing, and storage integration.
6. Complete Task 6 agency-wide attribution, onboarding, reporting, and permission reconciliation.

Each task ends with its own focused tests and commit. PostgreSQL/RLS, real provider sandbox, browser, and full CI verification are release gates. If an external provider or CI account restriction blocks a test, mark that acceptance criterion blocked rather than substituting a mock success.
