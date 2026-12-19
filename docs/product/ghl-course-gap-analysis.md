# GoHighLevel A–Z course: Operza capability and product-gap review

**Reference:** “GoHighLevel A–Z: The Complete FREE Course (Updated)” — GHL Wizard, published 19 September 2026, runtime 11:56:41. Video ID: _v8jFKxKr18.

**Evidence boundary:** This review uses the complete English caption transcript (17,717 segments), all 29 chapter markers, and an inspection of Operza Growth source on the latest agency-readiness branch. The embedded YouTube player did not render course footage in the inspection browser, so this is a full transcript/chapter and code audit, not a frame-by-frame visual teardown. No screen captures are claimed. Product code being present is not proof that a third-party provider is configured or operational.

## 1. Chapter-by-chapter extraction

| Timestamp | Course chapter | Workflow and behaviour described |
|---|---|---|
| 00:00 | Course orientation | Introduces the agency/sub-account product structure and the progression through CRM, automation, marketing and agency administration. |
| 03:51 | Ask AI | A natural-language assistant helps create or configure business assets, connect app actions and triggers, and assemble multi-step workflows. Generated assets are inspected in their owning modules. |
| 33:04 | Launchpad | Guided first-run setup provides shortcuts for common integrations and business connections. The same settings remain accessible later. |
| 35:28 | Dashboard | Customisable widgets let operators retain role-relevant metrics; AI can interpret charts and explain metric changes. |
| 45:44 | Conversations | One inbox combines messaging channels with human/AI handling, templates, links, attachments/media and appointment-related actions. |
| 58:27 | Calendars | Configure calendar types, availability, team assignment/round robin, external calendars, public booking, manual appointments, cancellations and confirmations. |
| 1:23:53 | Contacts | Central contact record with fields/tags, CSV import and field mapping, deleted-contact recovery, tasks and follow-ups. |
| 1:44:14 | Opportunities and pipelines | Deal stages, values and probability are connected to qualification, follow-up and customer-onboarding automation. |
| 2:00:38 | Payments and products | Products, invoices, pricing, payment gateways, subscriptions and payment-linked customer journeys. Live processing depends on valid provider credentials and compliance. |
| 2:31:29 | AI Studio and vibe coding | Prompt-led creation of lightweight apps, dashboards and sites; conversational iteration; forms connected to CRM/workflows; publishing, domains and SEO. |
| 2:47:13 | AI Agent Studio | Managed agents use event triggers, app/tool connections, knowledge sources, reusable skills/instructions and a lifecycle including folders and publish/unpublish. |
| 3:03:27 | AI Voice Agents | Configure voice persona and call behaviour, SMS/booking/payment-link actions, phone numbers and inbound routing, with human/no-answer fallback paths. |
| 4:00:11 | Conversation AI and chatbots | Prompt-driven and flow-driven bots use knowledge, testing, follow-ups and channel settings; appointment actions include cancel/reschedule. |
| 4:33:00 | Content AI | Writing tools rewrite, correct, simplify, expand or shorten copy; image generation exposes styles/variations and usage/cost information. |
| 4:38:04 | AI Builder | Natural-language prompts create multi-step workflows, with conversational revisions and step-level editing. |
| 4:39:55 | Marketing and Social Planner | Multi-network publishing, AI copy variations, bulk scheduling, evergreen queues, RSS-fed content and expired-connection notifications. |
| 5:09:47 | Email marketing | Visual email creation, test sends, newsletters and nurture campaigns, workflow delivery, open/click tracking and deliverability practices. |
| 6:02:26 | Automations and workflows | Trigger/action/condition/wait paths, branching, templates, test execution, run history and performance monitoring. |
| 6:37:38 | Events | Online and in-person event setup, venue/video details, tickets/capacity, agenda/speakers, event page preview and publishing. |
| 6:45:58 | Sites and AI Website Builder | Prompt-led site creation, chat-based revisions, CRM-connected forms, custom domains, preview and SEO controls. |
| 6:55:45 | Forms, surveys and quizzes | Forms capture fields; surveys present questions sequentially; quizzes score answers and produce outcomes/recommendations. Assets can be embedded or connected to workflows. |
| 7:31:02 | Communities and memberships | Open/closed/private communities, invitations and member roles, groups/content, course access and automated onboarding. |
| 8:33:13 | Media storage | Folder-based asset library, uploads, trash/usage indicators, stock-media sources and AI-generated imagery. |
| 8:36:28 | Reputation management | Review-request workflows, listing context, review links and branded QR codes. |
| 9:11:20 | Reporting | Select metrics, compose custom reports with visual/content elements, choose recipients, test and schedule delivery. |
| 9:21:25 | App marketplace | Browse/connect apps and marketplace assets; submit/list assets and use review/approval workflows. |
| 9:37:37 | Sub-account settings | Business profile, account configuration, custom values/fields, domains, notifications and integrations. |
| 10:45:23 | AI pricing | Feature-level AI consumption, usage/charging modes, workspace/sub-account plans and budget controls. |
| 10:54:51 | Agency view | Manage sub-accounts, SaaS plans/entitlements, access and roles, white-label settings, agency integrations and resold capabilities. |

## 2. Existing Operza capabilities to preserve

The current product already has a substantial foundation. These modules should be enhanced in place, not recreated:

- **CRM:** Contacts, contact detail, smart lists, tasks, opportunities/Kanban, custom values, imports/exports and merge flows.
- **Communication:** Conversations inbox, snippets, phone system, telephony configuration, call logs, consent ledger and Copilot proposal review.
- **Scheduling:** Calendar configuration, weekly availability, round robin, public booking, Google/Outlook connection flows and conflict prevention. Live two-way sync still needs environment-level verification.
- **Automation:** Visual workflow canvas, templates, branching, wait/loop/filter and AI node types, execution records, durable queues and approval gates.
- **Commerce:** Products, store, invoices/payments, payment links, orders, coupons, subscriptions, affiliates/referrals and agreements.
- **Growth:** Campaigns, email templates, social planner, prospecting, funnels, websites, forms/surveys, blogs, reputation, QR codes and media library.
- **Agency/platform:** Sub-accounts, snapshots, branding, settings, integration directory, developer/webhook pages, reporting, usage, notifications and client portal.
- **AI foundation:** Copilot and RAG/knowledge training, proposal inbox, provider gateway, bounded agent runtime, specialist definitions, memory repository, run-plan persistence and deterministic evaluations.

The most valuable architectural advantage to retain is the shared tenant-scoped data model, durable workflows and explicit human approval for sensitive operations. Competitor parity must not weaken those controls.

## 3. Gap and parity matrix

| Course capability | Operza evidence | Assessment and recommended treatment |
|---|---|---|
| CRM and pipelines | Contacts, contact detail, smart lists, opportunities and tasks | Strong core. Add contextual contact conversation actions and a nested AND/OR smart-list builder; do not replace CRM. |
| Unified inbox | Conversations, phone system, messaging and consent APIs | Present, but inbox UX and provider-backed channels need work. Distinguish provider sandbox state from live delivery. |
| Calendars | Calendars, PublicBooking, scheduling routes and calendar-sync module | Feature core and OAuth surfaces exist. Verify live sync, time zones, conflict recovery, rescheduling and cancellations. |
| Visual automation | Workflows, WorkflowCanvas, workflow engine and action governance | Strong foundation. AI workflow node types exist, but prompt-to-workflow generation is not a complete authoring journey. Add draft generation without bypassing validation/simulation/approval. |
| AI Agent Studio | Existing panel, AI 2.0 API module, repository, specialist definitions and bounded runtime | A material integration defect existed: the main API server did not mount the AI 2.0 route. The original panel did not show saved agents or consent-backed memory and created agents with only a name/persona/model. Run records are validated plans, not proof of autonomous execution. This branch mounts the API, reports persistence availability, and exposes a dedicated studio with agent configuration, model readiness, saved agent records, consent-backed memory, plan history and evaluations. Full agent execution/lifecycle remains future work. |
| Voice AI agent builder | PhoneSystem and voice session manager | Telephony setup is not a full voice-agent builder. Persona/prompt, call actions, routing and human handoff need a coherent dedicated workflow. |
| Conversation AI builder | AiTrainer persona/knowledge/testing and Copilot proposal governance | Useful foundation, but no visual conversation-flow editor with channel-specific rules, follow-ups and appointment actions. |
| Content AI | Provider/Copilot foundation | No dedicated cross-product writing/image authoring workspace is evidenced. Add text assistance inside campaign/social/site editors first; expose image generation only with configured providers and usage tracking. |
| AI Website/App builder | Websites, Funnels and VisualPageBuilder | Visual CMS/page editing exists; natural-language site/app generation and conversational editing are not established as complete. Generate drafts into existing editors; never auto-publish. |
| Social planner | Social page lists Facebook, Instagram, LinkedIn, TikTok and Google | Planning UI exists; prior product audit classifies live multi-account publishing as simulated/sandbox. Bulk, RSS and evergreen queues are not evidenced. Verify provider OAuth before increasing channel breadth. |
| Email deliverability | Campaigns, templates, dispatch and open/click tracking | Broadcast core exists. Sender warm-up and a dedicated deliverability console are not evidenced. Add verified-domain, bounce/suppression and test-send controls; do not fake reputation status. |
| Events/ticketing | No Events page/API/database module found in the reviewed tree | Missing as a first-class module. New P2 module: registration, capacity/tickets, venue/virtual links and workflow events. |
| Scored quizzes | Forms supports Forms and Surveys with basic field types | Scoring, branching outcomes and recommendations are absent. Extend the existing form schema and public renderer instead of creating another form system. |
| Communities | Memberships manages courses, offers, members and lessons | Course delivery exists; community groups, feeds, roles and moderation are not evidenced. Add only with moderation/permissions/notifications defined. |
| Media/stock storage | MediaLibrary supports folders and uploads | Existing audit notes local storage. Persistent S3/R2 storage and stock/AI-media connections need completion. |
| Reputation/listings | Reputation page, public review route, QR engine | Review-request and QR foundation exists; live listing synchronisation is not proven. |
| Custom/scheduled reporting | Reporting, dashboard and analytics modules | Core reporting exists. Custom report composition, recipients and scheduled delivery need explicit verification and extension in the same module. |
| Marketplace | AppsDirectory, Integrations and Marketplace 2.0 backend | Connector catalogue/governance exists; production installation, billing and payouts depend on live infrastructure and compliance. |
| Agency/SaaS controls | SubAccounts, Snapshots, Branding, Settings and PlanUsage | Sub-account, roles, snapshots, branding and entitlements exist. AI feature-level usage/pricing is not yet a complete cost console; only authoritative ledger/provider measurements should be shown. |
| Launchpad | OnboardingTour, app launcher and integrations pages | Tour and app directory exist; guided connector checklist and completion state need improvement. Build over existing connection-state data. |

## 4. Navigation and UI/UX principles

1. **Keep the six existing navigation pillars.** The product already groups CRM/Pipelines, Marketing/Sites, Automation/AI, Commerce/Billing, Client Experience/LMS and Agency/Platform. AI Agent Studio is promoted to its own destination; knowledge-base training remains separate.
2. **Respect module ownership.** Contacts owns contact records, Conversations owns message history, Calendars owns bookings and Workflows owns execution. AI should generate drafts/proposals and deep-link to those modules rather than duplicate their data.
3. **Show operational truth.** Model readiness, provider connection, validated plans, simulated actions and completed external actions are distinct states.
4. **Design for narrow screens.** Agent cards, tool permissions and form grids must wrap without horizontal overflow. A full browser/device regression across every existing page is still a release requirement.
5. **Keep high-risk actions governed.** Financial, destructive and external-communication operations must remain behind server-side role checks and human approval.

## 5. Changes made on the feature branch

- Mounted the existing AI 2.0 router in the authenticated API server.
- Added explicit persistence metadata for AI agent/run/memory reads and fail-closed HTTP 503 responses when writes are attempted in JSON mode without durable PostgreSQL.
- Added a dedicated protected AI Agent Studio route and navigation item; kept AI Knowledge & Training separate.
- Expanded Agent Studio with saved agent records, specialist starting points, configurable model/persona/instructions/limits/tool allowlist, model readiness, run-plan history/cost, consent-backed memory and deterministic safety evaluations.
- Default agent configuration uses the local deterministic model and a read-only CRM search tool. Unavailable paid models cannot be selected.
- Added a clear label that stored run records are validated plans and do not imply execution of tools or autonomous task completion.
- Added responsive styling and tests for safe agent-payload construction, tool allowlisting, cost formatting, API route registration and JSON-mode persistence behaviour.

## 6. Remaining roadmap

**P1 — Complete existing workflows:** connect persisted agents to bounded runtime execution with tool traces, proposal creation, approved dispatch and pause/archive lifecycle; add agent-specific knowledge; implement prompt-to-workflow authoring; build voice-agent configuration and inbound human handoff; add in-context Content AI; verify production social/email providers and deliverability; complete cloud media storage.

**P2 — Add missing product modules:** Events/ticketing, scored quizzes, community groups, richer social queues, custom/scheduled reports and a Launchpad connection checklist. Each module needs data model, API, UI, tenant isolation, authorization and regression coverage—not just a navigation link.

**Release gate:** run unit/API/web tests and browser acceptance at desktop/tablet/mobile breakpoints against PostgreSQL, then verify every external provider in sandbox and production-like credentials. A successful TypeScript build alone does not prove provider delivery or product readiness.


---

## 9. Expanded reference review: seven supplied GHL and n8n tutorials

The original GHL A–Z course is not treated as the sole specification. The following seven supplied videos were inspected for title, description, chapter structure where published, and their relationship to Operza's source architecture. Two GHL videos do not expose chapter markers in the accessible page metadata. TubeAlfred transcript retrieval was unavailable during this pass because its account reported zero remaining credits. The YouTube player did not provide decoded frames to the browser inspection session. Therefore, this is an expanded chapter/metadata and product-workflow review, not a claim that all seven videos were transcribed or visually inspected frame by frame. No video screenshots are represented as captured evidence.

| Video | Identified title | Exposed structure | Product implications |
|---|---|---|---|
| [EiqPApTq564](https://youtu.be/EiqPApTq564) | The ONLY Video You Need To Master GoHighLevel — GoHighLevel Full Tutorial 2025 | Introduction; agency overview and settings; sub-account overview and settings; imported snapshot repair; domain connection; upsells/downsells; custom values; automations. | Agency and location scopes must be explicit. Snapshot/template import needs dependency checks, custom-value mapping, domain readiness, integration readiness and a post-import validation checklist. Upsell/downsell must be represented as a checkout/order relationship, not merely a product field. |
| [_v8jFKxKr18](https://youtu.be/_v8jFKxKr18) | GoHighLevel A–Z: The Complete FREE Course (Updated) | 29 chapters; detailed in section 1. | Broad CRM, AI, marketing, automation, event, site, community, reputation, reporting and agency parity reference. |
| [92u9niGUpl0](https://youtu.be/92u9niGUpl0) | GoHigh Level Masterclass — Full Course | No chapter markers exposed in inspected metadata. | Treat as a secondary GHL course reference, but do not infer unseen module coverage. |
| [lHKOZLNRXKI](https://youtu.be/lHKOZLNRXKI) | GoHighLevel Tutorial — Learn GoHighLevel Step-by-Step for Beginner | No chapter markers exposed in inspected metadata. | Useful as a beginner-oriented onboarding reference; do not infer unseen steps from its title alone. |
| [k4jKclPne9I](https://youtu.be/k4jKclPne9I) | Build & Sell n8n AI Agents & Automation (Full Detailed Course) | 00:00 intro; 03:21 agent/automation basics; 08:24 auto email reply; 40:32 inventory management; 1:25:20 voice-command Jarvis; 2:25:54 website upgrade/downgrade; 2:33:36 AI voice calling agent; 3:56:39 selling psychology; 4:23:32 outro. | Demonstrates commercially useful cross-module workflows: email triage, inventory events, voice-triggered commands, website operations and voice calling. Operza needs a real shared trigger/action model and auditable connectors so these are workflows, not disconnected demos. |
| [vamZqhpG3qI](https://youtu.be/vamZqhpG3qI) | n8n Masterclass 2026: AI Agents, RAG & How to Sell What You Build | 00:00 intro; 04:47 agent vs chatbot and basics; 54:06 triggers; 1:17:58 node types; 1:41:01 data flow; 2:42:13 course break; 2:46:10 chatbot; 3:16:01 agent vs chain; 3:42:39 practical build; 4:08:00 LLM parameters; 4:34:45 personal branding; 6:05:10 vector databases; 7:01:02 RAG chatbot. | Operza's builder must show typed inputs/outputs and data lineage, distinguish deterministic chains from autonomous agents, support explicit model parameters, and make retrieval sources/citations visible. |
| [DkV7ztrhLh8](https://youtu.be/DkV7ztrhLh8) | Complete n8n Masterclass: Build AI Agents & Automate Workflows (Zero to Hero) | 00:00 intro; 00:43 automations vs agents; 16:38 foundations; 53:07 nodes; 1:13:20 automation; 1:18:08 deep dive; 1:55:56 JSON; 2:27:32 API; 2:40:41 automation; 3:31:37 AI agents; 4:27:29 Gmail reply agent; 5:01:32 Telegram assistant; 5:13:08 single agent; 6:03:19 multi-agent system; 6:35:19 AI to application; 7:05:17 local/cloud hosting; 7:18:15 cloud hosting. | JSON payload inspection, API nodes, trigger-based automation, agent tool execution, multi-agent delegation, app generation and hosting are essential advanced workflows. Execution inspection and deployment controls must be first-class product surfaces. |

### 9.1 Cross-product design conclusions

**Agency and workspace boundaries.** GHL's agency/sub-account model and its snapshot onboarding make a clear distinction between platform-level configuration and client-workspace configuration. Operza already has agencies and locations. Navigation, settings, billing, usage, providers, templates and role assignments must visibly indicate the current scope. Never silently copy a provider credential, phone number, domain, sender identity or payment account when cloning a workspace.

**Templates and portability.** A snapshot is more than a database copy. It is a dependency-aware package: workflows, forms, funnels, websites, custom values, calendars, tags, pipelines, templates and configuration references. Import should produce a preflight report with resolved, missing, conflicting and secret-dependent resources; map custom values; preserve source references; require explicit remapping for secrets; and validate before publish. n8n JSON import/export is a useful interoperability target, but credentials must not travel as plaintext and imported workflows should remain inactive until reviewed. See the official n8n export/import guidance and its warning about sensitive credential exports.

**Automation vs agent.** A workflow is deterministic orchestration; an agent is a bounded reasoning step that may choose from explicitly permitted tools. A workflow can call an agent node, and an agent can request tools, but neither should bypass workflow permission checks, idempotency, tenant context, rate limits or human approval. Keep these concepts separate in the UI and execution model.

**Node canvas.** Each node should declare input/output schema, configuration, credential references, retry policy, timeout, error output and risk class. The canvas needs a node library, searchable node configuration, connection validation, run-data inspector, pinned test input, partial execution, draft/published version separation, and run history with node-level inputs/outputs. Long waits and approval waits must persist, not occupy a worker or rely on browser timers.

**Execution lifecycle.** Every execution should have a stable ID, trigger payload, published workflow version, start/end timestamps, state (queued/running/waiting/succeeded/failed/cancelled), node trace, retry lineage, redacted inputs/outputs, structured error, and replay controls. n8n's documentation describes persisted Wait execution, resume URLs, manual partial execution and error workflows; these are important patterns, not optional visual niceties.

**AI Agent Studio.** The configuration UI should cover role/persona, system prompt, model/provider, temperature, max output tokens, step/tool-call/time budgets, tools, knowledge sources, memory scope/retention, structured output, timeout, fallback, and approval policy. Test mode should expose the prompt/context, tool-call proposal, authorization result, tool result, citations and token/cost usage. Publishing must promote a tested immutable version; rollback must be available. A workflow import should map supported nodes and clearly mark unsupported nodes, expressions, credentials and community nodes for manual repair.

**Voice AI and Conversation AI.** Use separate products and lifecycle surfaces. Voice configuration includes inbound/outbound eligibility, assigned number/provider, voice, language, timezone, greeting, first-speaker behavior, silence thresholds, interruption/barge-in, speech recognition, pronunciation hints, call transfer, fallback/handoff, recording consent, transcript retention and post-call actions. Conversation AI config includes channel/widget, knowledge sources, allowed actions, lead capture, booking, business hours, human handoff, fallback, conversation testing and transcript analytics. A web-call test does not verify PSTN transfers; phone-provider validation is a separate release gate.

**Content, website and workflow AI.** AI generation should be an assistant inside the real editor, not a parallel fake builder. Generated content should be editable, diffable and versioned; user confirmation is required before publish/send. Site generation should create editable page sections, theme tokens, responsive layouts, forms, metadata and SEO settings. Workflow generation should output a typed graph that passes static validation before save or activation.

**Quiz and event journeys.** A quiz is not just a form with a score column. It needs option-level points, optional category scores, normalized percentage, configurable score tiers, result sections, dynamic copy and CTAs, CRM field/tag mapping and workflow triggers. Multi-select scoring must define whether option points sum and how the maximum score is calculated. Event management needs RSVP and ticketed event types, ticket tiers, sale windows, capacity, coupons, public details/schedule/checkout pages, registrations, attendee records, QR check-in, cancellation/refund rules and reminder workflows.

**Social and email delivery.** Separate post composition from provider delivery. Social publishing needs channel-specific validation, media constraints, previews, scheduled queue, retries, provider post IDs, token-expiry state, and post analytics. Email needs sender-domain authentication (SPF/DKIM/DMARC), bounce/complaint suppression, unsubscribe handling, verified sender identities, rate limits, warm-up/readiness indicators, test sends and per-recipient delivery events. A campaign marked "sent" must not be confused with accepted, delivered, bounced or opened.

**Media storage.** Store media as tenant-scoped objects with metadata in the database, not as base64 in JSON records. Use object storage (S3-compatible), signed upload/download URLs, MIME and size validation, checksum, image dimensions, generated thumbnails, folder/tag organization, lifecycle policy, usage references and soft deletion. Local disk can be a development adapter, not a multi-tenant production storage claim.

**Reporting and AI usage.** Metrics must derive from real event/transaction records and disclose time zone, date range, attribution and missing-provider data. Agency AI controls need budget period, hard/soft cap, alert thresholds, model allowlist, per-location limits, per-agent limits, usage attribution, export and audit history. Model pricing should be configurable and time-versioned; estimated cost must not be presented as actual provider billing.

### 9.2 Recommended Operza navigation and screen model

Retain Operza's existing navigation and feature ownership. Do not replace the application shell or create a second disconnected control center.

- **AI:** Overview; Agent Studio; Voice Agents; Conversation AI; Knowledge & Training; Model & Provider Settings; Usage & Governance; Evaluations.
- **Automation:** Workflows; Templates; Executions; Webhooks; Credentials & Connections; Error Workflows.
- **Marketing:** Campaigns; Social Planner; Email; Content Studio; Media Library; Reputation.
- **Sites & Capture:** Websites; Funnels; Forms; Quizzes; Events; Booking.
- **Agency:** Workspaces; Snapshots; Onboarding; Branding & Domains; Integrations; Roles & Permissions; Billing; AI Usage.

Every screen should have a consistent title/action bar, workspace scope indicator, primary action, search/filter controls, saved views where appropriate, meaningful empty states, loading/error/retry states, and contextual help. Editors should use a list/detail or three-pane pattern appropriate to the task; execution inspection should use a timeline with a selected node detail panel. Settings should be grouped by scope and consequence, with advanced settings collapsed until needed. Avoid glassmorphism and excessive decorative dashboard cards.

### 9.3 Work still required before parity can be claimed

The current branch contains an initial AI Agent Studio surface and an existing bounded runtime, but these are not yet proof of full feature parity. Remaining engineering work includes:

1. Add provider-backed execution tests for each configured provider; make unavailable providers visibly unavailable instead of presenting a model as ready.
2. Persist run traces, tool results, approvals, model usage and citations consistently; verify tool permissions against the current actor and tenant for every call.
3. Build the Voice and Conversation AI configuration/test/analytics surfaces and connect an actual supported speech/telephony provider before claiming live calls.
4. Add the Content AI editor actions and generation APIs, then wire AI workflow/site generation into existing editors.
5. Finish quiz categories, multi-select scoring and result tiers; implement event/ticket/registration/check-in data model and pages.
6. Replace social mock publishing with provider adapters and delivery reconciliation; implement email sender-domain verification and event-based delivery metrics.
7. Introduce a production object-storage adapter and migration plan for existing media; add lifecycle and access-control tests.
8. Build reporting from persisted events and complete agency-level onboarding, budget enforcement and AI usage attribution.
9. Run repository-wide typecheck, unit/integration tests, browser E2E, migration checks, security review and CI. A CI run that fails before allocating a runner is infrastructure-blocked, not a passing test.

### 9.4 Evidence and reference sources

- User-supplied GHL agency walkthrough: https://youtu.be/EiqPApTq564
- User-supplied GHL A–Z course: https://youtu.be/_v8jFKxKr18
- User-supplied GHL masterclass: https://youtu.be/92u9niGUpl0
- User-supplied beginner GHL tutorial: https://youtu.be/lHKOZLNRXKI
- User-supplied n8n AI automation course: https://youtu.be/k4jKclPne9I
- User-supplied n8n AI/RAG masterclass: https://youtu.be/vamZqhpG3qI
- User-supplied n8n automation/agent masterclass: https://youtu.be/DkV7ztrhLh8
- [HighLevel Voice AI agent creation and deployment](https://help.gohighlevel.com/support/solutions/articles/155000004107-how-to-create-voice-ai-agents)
- [HighLevel Voice AI flow builder](https://help.gohighlevel.com/support/solutions/articles/155000009134)
- [HighLevel quiz scoring, categories and result pages](https://help.gohighlevel.com/support/solutions/articles/155000004750-how-to-set-up-quiz-scoring-categories-and-result-pages)
- [HighLevel event management and ticketing](https://help.gohighlevel.com/support/solutions/articles/155000009809-event-management-ticketing-full-guide)
- [n8n workflow export/import](https://github.com/n8n-io/n8n-docs/blob/main/docs/build/manage-workflows/export-and-import.md)
- [n8n workflow execution model](https://github.com/n8n-io/n8n/blob/master/docs/backend/workflow-execution.md)
- [n8n error handling](https://github.com/n8n-io/n8n-docs/blob/main/docs/build/flow-logic/handle-errors-gracefully.md)
