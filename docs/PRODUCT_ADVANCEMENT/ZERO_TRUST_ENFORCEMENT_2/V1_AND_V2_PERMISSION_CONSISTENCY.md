# V1 and V2 Permission Consistency

## 1. Unified Policy Engine
Both legacy v1 routers (`apps/api/routes/*.mjs`) and v2 routers (`crm2.mjs`, `agency2.mjs`, `reporting2.mjs`, etc.) now delegate permission checks to `checkActorPermission` in `packages/platform-core/src/security/route-authz.mjs`.

## 2. API Key vs. Cookie-Session Resolution
During Stage 25 regression testing of `@operza/api`, we identified and fixed a subtle permission-expansion edge case in `route-authz.mjs`:
- **Cookie-Session Actors (`!actor.apiKey`)**: `LEGACY_SCOPE_EQUIVALENTS` maps legacy v1 scope names (e.g., `opportunities:read`, `tasks:read`, `pipelines:read`) to modern RBAC permissions (`opportunities:manage`, `contacts:read`, etc.) so RBAC roles and custom roles behave consistently across v1 and v2 routes.
- **API Key Actors (`actor.apiKey`)**: `LEGACY_SCOPE_EQUIVALENTS` is **not** expanded. API keys must hold the exact `requiredPerm` or `alternativePerms` in `actor.scopes` (verified by `conversations-api.test.mjs`: an API key with `['contacts:read']` is strictly denied `403` on `GET /api/crm/conversations`).
