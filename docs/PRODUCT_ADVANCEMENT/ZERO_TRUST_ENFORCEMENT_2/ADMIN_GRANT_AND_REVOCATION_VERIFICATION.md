# Admin Grant and Revocation Verification

## 1. Centralized Access Management (`agency2.mjs`)
Administrators manage dynamic access policies through:
- `POST /api/agency/v2/access-management/grants`
- `POST /api/agency/v2/access-management/exclusions`
- `DELETE /api/agency/v2/access-management/policies/:id`

## 2. Immediate Effect Without Re-Login
Verified in `packages/platform-core/test/security/stage25-zero-trust-routes.test.mjs`:
1. Initially, `sales_rep` (`Sales1`) cannot see Owner A's opportunity (`403` on detail, omitted from list and `pipeline-summary`).
2. Owner A creates an agency-wide CRM grant (`module: 'crm', permission: '*', dataScope: 'agency', targetType: 'all_active_users'`) -> returns `201`.
3. On the **very next request** with the same session cookie (no re-login), `Sales1` immediately sees Owner A's opportunity in `GET /api/crm/opportunities`.
4. Owner A creates an individual exclusion (`userIds: [salesUser.id], module: 'crm', permission: '*'`) -> returns `201`.
5. On the **very next request**, `Sales1` immediately loses access (`403` / filtered out).
