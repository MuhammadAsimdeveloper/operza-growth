# Attack Surface Inventory

- **HTTP API (`apps/api/server.mjs` + 31 route modules):** Auth/OTP/OAuth, Agency Governance & Access Management (`/api/agency/v2/access-management/*`), CRM Contacts/Opportunities/Customer 360, Unified Inbox & Support, Engagement, Workflows, Integrations/Zapier, AI Copilot, Marketplace, Analytics, Commerce/Stripe, Websites/Funnels, Customer Portal, `/metrics`.
- **Database (`packages/db/migrations/001`–`055`):** 137 public tables including `agency_teams`, `agency_team_members`, `agency_access_policies` (Migration 055).
- **Frontend (`apps/web/src/`):** 74 React pages, Service Worker (`sw.js`), `AgencyGovernance2Panel.tsx` (`Access Management` tab).
