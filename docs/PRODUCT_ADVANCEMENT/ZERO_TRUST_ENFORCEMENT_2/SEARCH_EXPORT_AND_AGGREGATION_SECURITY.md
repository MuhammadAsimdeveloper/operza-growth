# Search, Export, and Aggregation Security

## 1. Pipeline Summary Aggregation (`opportunities.mjs`)
`GET /api/crm/opportunities/pipeline-summary` previously aggregated all opportunities in the agency/location regardless of user scope. In Stage 25, `pipeline-summary` filters candidate opportunities through `filterRecordsByAccessPolicy` before computing stage counts and total monetary values, preventing data-existence or revenue inference by `own`-scoped users.

## 2. Reporting & Safe Query Builder (`reporting2.mjs`, `@operza/platform-core`)
- `reporting2.mjs` enforces `checkActorPermission` and `filterRecordsByAccessPolicy`.
- `Safe Report Query Builder` enforces metric allowlists, permissions, bounded limits, PII redaction, and CSV formula injection defense (verified in `@operza/platform-core` unit tests).
