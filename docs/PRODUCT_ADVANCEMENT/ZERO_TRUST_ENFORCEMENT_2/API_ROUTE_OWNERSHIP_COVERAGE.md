# API Route Ownership & Authorization Coverage

## 1. Route Module Classification (31 / 31)
Verified by `node scripts/security-coverage-gate.mjs` (`0 unclassified`, `0 cookie-session bypasses`):

| Category | Modules | Enforcement Mechanism |
| --- | --- | --- |
| **Hardened CRM & Zero-Trust Policy** | `crm2.mjs`, `contacts.mjs`, `opportunities.mjs`, `tasks.mjs`, `reporting2.mjs` | `checkActorPermission` + `evaluateDataAccess` / `filterRecordsByAccessPolicy` |
| **Hardened v1/v2 Domain Routers** | `agency.mjs`, `agency2.mjs`, `ai2.mjs`, `automation2.mjs`, `billing.mjs`, `conversations.mjs`, `copilot.mjs`, `courses2.mjs`, `domains.mjs`, `engagement2.mjs`, `forms.mjs`, `funnels.mjs`, `integrations.mjs`, `oauth.mjs`, `payments.mjs`, `pipelines.mjs`, `prospecting.mjs`, `reviews.mjs`, `scheduling.mjs`, `sites2.mjs`, `support2.mjs`, `telephony2.mjs`, `workflows.mjs`, `zapier.mjs` | `checkActorPermission` / centralized RBAC + tenant-scoped `runInTenantTx` |
| **Authentication & Public/Portal** | `auth.mjs`, `portal2.mjs` | Auth session lifecycle & portal customer session separation |

## 2. Legacy Cookie-Session Bypass Remediation
In Stage 25, all remaining inline `if (!actor || !actor.apiKey) return true;` bypasses were removed from:
- `apps/api/routes/tasks.mjs`
- `apps/api/routes/pipelines.mjs`
- `apps/api/routes/conversations.mjs`
- `apps/api/routes/forms.mjs`
- `apps/api/routes/funnels.mjs`
- `apps/api/routes/payments.mjs`
- `apps/api/routes/reviews.mjs`
- `apps/api/routes/scheduling.mjs`
- `apps/api/routes/workflows.mjs`
