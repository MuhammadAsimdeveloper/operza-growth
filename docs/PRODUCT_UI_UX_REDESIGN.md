# Operza Growth product UI redesign

## Route inventory

The inventory follows all 88 route declarations in `apps/web/src/App.tsx` (including aliases and fallbacks). Aliases are listed together because they render the same page component. Protected routes render inside `AppShell`; public campaign, authentication, website, and checkout routes use their own page components.

| Route(s) | Page/component | Main user tasks |
| --- | --- | --- |
| `/` (signed out), `/home`, `/overview`, `/landing` | Public home | Understand the product and navigate to platform information. |
| `/platform` | Redirect | Continue to `/platform/crm`. |
| `/platform/crm` | Platform CRM | Review public CRM capabilities. |
| `/platform/automation` | Platform automation | Review workflow capabilities. |
| `/platform/funnels` | Platform funnels | Review site and funnel capabilities. |
| `/platform/conversations` | Platform conversations | Review inbox capabilities. |
| `/platform/portal` | Platform portal | Review client portal capabilities. |
| `/platform/courses` | Platform courses | Review learning and membership capabilities. |
| `/platform/reporting` | Platform reporting | Review reporting capabilities. |
| `/pricing`, `/about`, `/docs`, `/blog` | Public product information | Review plan state, company information, guides, and articles. |
| `/login`, `/signup` | Authentication | Sign in or create a workspace using the existing authentication methods. |
| `/f/:slug` | Public form | Submit a published lead or survey form. |
| `/book/:id` | Public booking | Select and submit an appointment slot. |
| `/pay/:slug` | Public checkout | Complete an available checkout flow. |
| `/review/:id` | Public review | Submit a review response. |
| `/portal/:contactId`, `/client-portal/:contactId` | Public client portal | View the contact's portal experience. |
| `/funnel/:slug`, `/v/:slug` | Public funnel | Navigate a published funnel and submit its steps. |
| `/site/:slug`, `/site/:slug/:pageSlug`, `/w/:slug`, `/w/:slug/:pageSlug` | Published website | View a published site or page. |
| `/certification`, `/verify-cert` | Academy/certification | View academy material and certificate verification. |
| `/`, `/dashboard` | Workspace overview | Review actual CRM, inbox, workflow, and approval counts; move to follow-up work. |
| `/command-center`, `/command` | Command Center | Review workspace operations and open supporting tools. |
| `/conversations` | Inbox | Find threads, review message history, and respond to contacts. |
| `/phone` | Phone system | Access the existing softphone and telephony controls. |
| `/snippets` | Message snippets | Create and manage reusable responses. |
| `/calendars` | Calendars | Manage calendars, availability, and appointments. |
| `/contacts` | Contacts | Search, filter, create, edit, and manage contact records. |
| `/contacts/:id` | Contact detail | Review contact profile, timeline, notes, tasks, deals, and inbox context. |
| `/tasks` | Tasks | Review, assign, create, and transition work items. |
| `/opportunities` | Sales pipeline | Review pipeline totals, move opportunity cards, and create deals. |
| `/reputation` | Reputation | Review reputation activity and manage review-related work. |
| `/smart-lists` | Smart Lists | Manage saved contact segments and their criteria. |
| `/payments` | Payments | Review payment activity and available payment operations. |
| `/store`, `/products` | Store and products | Manage product catalog and store records. |
| `/payment-links` | Payment links | Create and manage checkout links. |
| `/coupons` | Coupons | Create and manage discounts. |
| `/custom-values` | Custom values | Manage workspace values used in templates and workflows. |
| `/audit-log` | Audit and security | Review security and administrative events. |
| `/orders` | Orders | Review and manage customer orders. |
| `/subscriptions` | Subscriptions | Review subscription state and available lifecycle actions. |
| `/documents` | Documents | Manage contracts and customer documents. |
| `/campaigns` | Campaigns | Compose and manage marketing campaigns. |
| `/social` | Social planner | Schedule and review social content. |
| `/prospecting` | Prospecting | Search, qualify, and manage prospects. |
| `/media` | Media library | Browse and manage uploaded media. |
| `/templates` | Templates | Manage reusable email and content templates. |
| `/links` | Trigger links | Create and track trigger links. |
| `/affiliates` | Affiliates | Manage affiliate and referral activity. |
| `/funnels` | Funnels | Build and manage funnel pages and steps. |
| `/websites` | Websites | Create and manage websites and pages. |
| `/forms` | Forms | Build and manage forms and surveys. |
| `/blogs` | Blogs | Create and manage articles. |
| `/qr-codes` | QR codes | Generate and manage QR assets. |
| `/portal` | Client portal administration | Configure the authenticated client portal experience. |
| `/workflows` | Workflow builder and operations | Edit supported triggers and actions, simulate, run, and review executions. |
| `/memberships` | Memberships and courses | Manage course and membership content. |
| `/reporting` | Reporting | Review workspace metrics and reports. |
| `/notifications`, `/notification-center` | Notification center | Review and manage workspace notifications. |
| `/apps`, `/directory` | Apps directory | Find available Operza modules. |
| `/settings` | Settings | Manage the existing workspace settings. |
| `/sub-accounts` | Sub-accounts | Manage agency locations and sub-accounts. |
| `/snapshots` | Snapshots | Create and manage workspace snapshots. |
| `/integrations` | Integrations | Configure available provider connections and review their status. |
| `/ai-trainer` | AI trainer | Configure supported knowledge and AI behavior. |
| `/developers` | Developer hub | Manage developer resources and webhook/API setup. |
| `/branding` | Branding | Configure existing white-label settings. |
| `/consent-ledger` | Consent ledger | Review communication consent records. |
| `/copilot-inbox` | Copilot proposals | Review and approve or reject AI proposals. |
| `/plan-usage` | Plan usage | Review entitlements, quotas, and current consumption. |
| `/academy` | Academy | Access academy content. |
| `*` | Not found | Recover from an unknown route. |

## Existing interface audit

- The application already has route-level React components, CSS design tokens, light and dark themes, a grouped sidebar, responsive breakpoints, shared form/table primitives, and a dedicated workflow canvas. The redesign therefore extends the current stack rather than replacing its router, API, or data model.
- Fifty workspace page components use the shared `.operza-dashboard.atlas-dashboard` surface; specialized experiences such as the inbox, automation editor, and public site builder retain their task-specific layouts and receive the shared tokens, shell, and common control styling.
- The shell had repeated public links in its top bar, no persistent compact-sidebar mode, and search wording that implied whole-workspace search even though it searches contacts and opportunities. The top bar is simplified, compact navigation persists on desktop, and search labels match its actual scope without changing destinations or search behavior.
- The overview included a repeated large hero, synthetic rising sparklines, labels that implied trends without time-series data, and a fixed list of pipeline stages with a minimum visible bar. Those unsupported displays are removed; pipeline stages and counts now come from actual opportunity records.
- Existing contact detail contains profile, timeline, notes, tasks, deals, and inbox tabs. Opportunities and appointments currently navigate away to that full page when a contact is opened; the redesign keeps the full-detail route intact and prioritizes a clear, in-context contact preview where it can reuse loaded workspace data.
- Several legacy views use inline styles or page-specific markup. The shared system now covers the application shell, route/page surfaces, common cards, forms, tables, and dialogs; page-specific editors retain their domain controls and data contracts.

## Operza design direction

- Use a calm, neutral workspace with a restrained teal accent, readable contrast, fine dividers, compact square-cornered controls, and small, intentional elevation.
- Keep task data and actions ahead of decorative content. Use actual record counts and statuses; label unavailable data as unavailable and provide an empty state rather than a fabricated chart.
- Keep the global top bar for page context, the existing contact/opportunity search, application launcher, theme, help, notifications, and account. Keep module navigation in grouped sidebar sections.
- Add a persisted compact sidebar mode for desktop, with labels available as tooltips and a full-width drawer at mobile sizes.
- Apply shared typography, spacing, input, table, panel, focus, and dark-theme rules consistently; retain domain-specific layouts for inbox, opportunity board, calendar, reporting, and workflow canvas.
- Preserve existing API calls, permissions, route names, authentication, form actions, workflow schemas, and backend behavior.

## Verification approach

Run type checking, lint, production build, existing unit/integration suites, and the existing end-to-end suite. Inspect available public UI in the browser and exercise authenticated screens only with a safe local test account. Check desktop, tablet, and mobile widths for horizontal overflow and collapsed navigation. Any external provider or environment-dependent states must remain explicitly labeled as unverified.
