# Cross-Tenant & IDOR Test Results

- **Cross-Tenant Contact IDOR (`stage24-zero-trust-adversarial.test.mjs`):** Owner B attempting `GET`, `PUT`, and `DELETE` on Owner A's contact `/api/crm/contacts/:id` -> all denied (`403`/`404`).
- **Cross-Tenant Admin Grant IDOR (Scenario G):** Owner A attempting `POST /api/agency/v2/access-management/grants` targeting Owner B's `userId` -> **`403 CROSS_TENANT_USER_FORBIDDEN`**.
- **Horizontal User-to-User IDOR:** `sales_agent` A1 attempting to access `sales_agent` A2's private record under default `own` scope -> **`evaluateDataAccess` denies (`OWNERSHIP_REQUIRED`)**.
- **Customer Portal Ownership:** Unauthenticated `GET /api/portal/v2/me` returns `401`; cross-customer records isolated by session customer ID.
