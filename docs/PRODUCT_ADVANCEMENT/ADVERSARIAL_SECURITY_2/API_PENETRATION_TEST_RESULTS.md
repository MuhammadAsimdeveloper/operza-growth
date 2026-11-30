# API Penetration Test Results

- **BOLA / IDOR:** Tested on `/api/crm/contacts/:id`, `/api/agency/v2/access-management/grants`, and PostgreSQL `agency_access_policies` -> denied.
- **BFLA:** `read_only`, `support_agent`, and `location_manager` blocked from CRM writes/exports and agency-wide access grants (`403`).
- **BOPLA / Mass Assignment:** `contacts.mjs` strips `id`, `agencyId`, `locationId`, `createdAt`, `createdBy`, and strips `ownerUserId` for non-`agency`-scoped actors (verified `cA.data.agencyId !== 'forged-agency-id'`).
- **Injection / ReDoS / Prototype Pollution:** `@operza/action-governance` (`6/6` pass) rejects ReDoS patterns and `__proto__`/`constructor` keys; parameterized SQL queries enforced across `pgPool` repositories.
