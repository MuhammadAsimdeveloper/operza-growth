# Financial & Business Logic Security

- **RBAC Enforcement (`commerce2.mjs`, `support2.mjs`, `route-authz.mjs`):** `canActorViewFinancials` denies `sales_agent`, `support_agent`, `marketing_specialist`, and `read_only`.
- **Payment & Refund Contracts (`@operza/api`):** Deterministic Stripe adapter uses `Idempotency-Key` and fails closed on invalid credentials; legacy Stripe connector returns `403 PAYMENTS_DISABLED_PENDING_COMPLIANCE`; invoice PDF endpoint returns `404` cross-tenant.
- **No live payment credentials were used.**
