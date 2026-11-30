# Workflow & AI Security Results

- **Workflow Engine (`@operza/workflow-engine` 86/86 pass):**
  - Blocks raw HTTP nodes and direct URL nodes.
  - Enforces tenant/execution/action-bound human approval (`rejects self-approval`, `cross-tenant`, `expired`).
  - Sandbox expression engine evaluates without `eval`; 1,000-job chaos test confirms zero duplicate side effects.
- **AI Platform (`@operza/platform-core`):**
  - Write tools produce proposals only (`not_executed`), never direct execution (`test-e2e.mjs` Tests 16 & 87).
  - Memory Manager 2.0 isolates user memory, enforces consent/TTL, and rejects secret-like payloads.
  - RAG 2.0 isolates tenants and deleted documents.
