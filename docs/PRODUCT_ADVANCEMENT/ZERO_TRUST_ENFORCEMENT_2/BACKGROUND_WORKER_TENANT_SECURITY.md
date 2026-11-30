# Background Worker Tenant Security

## 1. Tenant-Bound Execution Leases & Receipts
Background workflow and outbox workers operate under `operza_worker` and `runInTenantTx`:
- Workflow triggers, wait-resume continuations, and action receipts (`Scenarios 1-30` in `@operza/platform-core`) are bound to `agencyId`, `locationId`, and `executionId`.
- Approval gates reject cross-tenant, cross-location, self-approval, expired, or mismatched execution/action bindings.
- Authoritative consent (`verifyAuthoritativeConsent`) fails closed when PostgreSQL pool is unavailable or consent is missing/revoked.

## 2. Verification
Verified in `@operza/platform-core` (`Workflow Operations 2.0: PostgreSQL Migration 050, FORCE RLS Tenant Isolation, Safe Retry, DLQ & Recovery`, `Database Security: operza_worker role claims and completes receipts under FORCE RLS`) and `@operza/api` (`Durable Workflow Execution & PostgreSQL Relational Integrity`).
