# Operza Sales Cadences, Unified Timeline and Provider Operations

**Implementation branch:** `feat/operza-sales-cadences-unified-timeline-2026-12-20`  
**Research/implementation date:** 20 December 2026  
**Release status:** Draft; automated tests and database migration are not yet verified in a runnable CI environment.

## Product direction

This enhancement extends the existing Agency → Location, CRM, Tasks, Unified Inbox, Workflow Engine, Integration Hub and Contact 360 architecture. It intentionally does not introduce a second scheduler, event bus, CRM record store or secret store.

The competitive patterns motivating the work are:
- HubSpot / monday / Pipedrive: reusable, structured sales follow-up sequences and human task steps.
- Zoho Blueprint: process rules with stage/enrollment requirements and explicit state transitions.
- n8n: traceable workflow runs, provider execution receipts and safe treatment of ambiguous external side effects.
- GoHighLevel: one agency/location workspace across CRM and customer operations.

## Sales Cadences

### Implemented

A cadence definition contains 1–30 ordered steps. In this release, supported step types are `task`, `call` and `email`. Each step has a stable ID, a title, operator instructions, a priority and an integer delay. Delays are cumulative from the enrollment start time.

Enrollment:
1. Validates that the cadence is active and the contact exists within the current location.
2. Validates that an optional opportunity belongs to that contact and location.
3. Prevents a duplicate active or paused enrollment for the same cadence/contact/opportunity.
4. Creates an ordinary Operza task for every cadence step, including task due dates and cadence references.
5. Records enrollment, task creation, task completion, pause, resume, stop and completion events.

The ordinary task lifecycle is the source of truth for step completion. Completing a generated task advances the enrollment. Pausing temporarily cancels its uncompleted generated tasks; resuming reopens only tasks whose steps remain scheduled. Stopping a cadence cancels the remaining steps and records the reason.

Automatic exit conditions are supported for:
- Inbound SMS reply (Twilio inbound webhook).
- STOP-style SMS opt-out keywords, routed through the existing consent/opt-out ledger.
- Public appointment booking.
- Opportunity status transitioning to won, lost or closed.

Active and paused enrollments are both stopped by a configured exit condition.

### Deliberate release boundary

Cadence email and call steps create tasks for an operator. **They do not send email, SMS or WhatsApp automatically.** This avoids claiming message delivery, consent, carrier compliance, unsubscribe handling or reply webhooks that have not been implemented end-to-end for every channel.

The reply exit event is currently wired to inbound SMS; it is not yet a universal reply event across all inbox channels.

## Unified Contact 360 Timeline

The existing contact timeline now aggregates activity from the same tenant/location-scoped systems:
- Contact and opportunity creation.
- Server-authored opportunity stage transition evidence.
- Normalized CRM tasks, including cadence-generated task references.
- Conversations and individual messages.
- Appointments and public booking activity.
- Cadence enrollment, generated task, step completion and exit events.
- Workflow execution log entries only where the log explicitly identifies the contact.
- External CRM sync links and their last successful sync timestamps.

The PostgreSQL-backed repository queries normalized tables. The in-memory path mirrors the major event sources for zero-database local development. Entries are sorted by event date and retain record IDs and event metadata for navigation.

This is a contact-centric activity projection, not a replacement audit log. The append-only audit event store remains authoritative for security and governance events.

## Workflow execution observability

The existing execution inspector now displays additional recorded data:
- Correlation and trace identifiers, trigger type and parent/root execution references.
- Node failure category, error details and dependency IDs.
- Redacted input/output summaries and bounded node details.
- External action receipts, provider IDs where available, action hashes and failure codes.

This enhancement improves inspection of existing persisted records. It does not claim to add full workflow replay, arbitrary per-node rewind or exactly-once delivery. An external provider without a verified idempotency capability must still treat a network timeout after dispatch as potentially indeterminate.

## HubSpot CRM integration

### Connection lifecycle

The HubSpot connector uses a HubSpot Service Key, stored once in Operza's encrypted vault. The connection remains pending until the provider-specific verification request succeeds. A failed verification leaves the connection in an error state. The credential and vault reference are not returned to the UI.

### Contact operations

The implemented adapter supports:
- Find a contact by email.
- Create a contact if absent.
- Update the matched contact using an explicit property allow-list.

Successful upserts require a real external contact ID receipt. Operza persists that ID in `integration_contact_links`, scoped by agency, location and connection. A failed provider operation does not create a sync link.

Contact 360 has a manual Sync HubSpot action. The workflow editor also exposes a HubSpot Contact Sync node. The workflow node identifies a connection by ID only; the worker revalidates that it is active, tenant-owned and has the expected provider, then resolves the encrypted credential inside the worker. The workflow action requires human approval. It is a CRM data operation, not a communication message, so it is not treated as SMS/email/WhatsApp opt-in.

### Not included

This is not a full bi-directional HubSpot sync engine. It does not yet include scheduled reconciliation, inbound HubSpot webhook subscription, conflict resolution UI, company/deal association sync, HubSpot custom property discovery, or bulk import/export. Provider search/upsert is an explicit operation, not an automatic background mirror.

Other adapters already present in Operza (for example email, SMS, WhatsApp and Stripe adapter families) continue to use their existing capabilities and consent/governance rules. This release adds HubSpot CRM and makes its provider connection usable in Contact 360 and workflows; it does not claim new implementation of all connector catalogue entries.

## Database changes

- Migration 059: tenant-scoped sales cadence definitions, enrollments, step executions and events; task-to-cadence link columns and uniqueness protection.
- Migration 060: tenant-scoped external CRM record link mapping.

Both migrations are forward-only. The CI migration label was updated to 001–060. The migration has not been executed against a live PostgreSQL instance in this environment.

## Verification plan and release gates

Run these in an environment with repository checkout and a functioning CI runner:

1. `npm --workspace=@operza/platform-core test`
2. `npm --workspace=@operza/db test`
3. `npm --workspace=@operza/workflow-engine test`
4. `npm --workspace=@operza/api test`
5. `npm run typecheck`
6. `npm run build`
7. Fresh PostgreSQL migration chain through 060, followed by RLS checks.
8. E2E CRM path: create cadence → enroll a location contact → complete tasks → verify progress/timeline → pause/resume/stop → verify exit event cancellation.
9. Provider test using a HubSpot Service Key on a test portal; confirm verification, find/upsert, external link persistence and redaction.
10. Workflow test with an active connection, pending human approval, successful receipt and a failed/ambiguous dispatch case.

Do not merge or deploy this feature until those gates run and are green. Never use a production HubSpot token in automated tests.

## Security properties

- Cadences, enrollments, tasks and timeline events use the existing tenant/location context.
- API routes reject contact/opportunity IDs not visible within the active location.
- The database enforces FORCE RLS for new sales cadence and external record link tables.
- Provider secrets are stored in the existing encrypted vault and are not placed in workflow JSON, API responses, logs or Contact 360.
- Workflow actions are verified against the tenant's active connection and still require the existing approval gate.
- CRM provider actions are distinct from communication channels; messaging continues to require consent.
- Contact sync has a provider receipt and tenant-scoped record-link mapping.
- Provider adapters do not claim idempotency unless the provider capability registry establishes it.

## Known verification limitation

Previous GitHub Actions attempts on this repository have terminated before runner assignment: jobs report `runner_id: 0`, zero steps and no logs, with downstream database, Redis, E2E and container gates skipped. Therefore, tests added in this branch are **not reported as passing** until a functioning runner executes them.
