# Operza Pipeline Blueprints — Product and Technical Design

**Status:** Approved implementation direction for the 19 December 2026 enhancement  
**Scope:** Existing Opportunities and Pipelines modules only

## Goal

Make pipeline stages enforce the minimum business data and operator checklist required to progress an opportunity. Calculate probability-weighted open revenue from each stage's existing probability configuration.

## User outcome

A location owner can configure each sales stage with required opportunity fields and checklist items. A salesperson can still drag a deal between stages, but the API will refuse the transition if requirements are incomplete. The response explains exactly what is missing, and the UI prompts the operator to supply missing fields and acknowledge the checklist. Once a valid transition succeeds, Operza records who moved the deal, from which stage to which stage, when, and which checklist items were acknowledged.

## Data contract

Each stage may include:

```json
{
  "id": "stage-id",
  "name": "Proposal",
  "probability": 65,
  "transitionRules": {
    "requiredFields": ["contactId", "value", "customValues.discovery_notes"],
    "checklist": [
      { "id": "discovery-complete", "title": "Discovery call completed", "required": true },
      { "id": "pricing-reviewed", "title": "Pricing reviewed", "required": true }
    ]
  }
}
```

Allowed required fields:
- Core fields: `name`, `value`, `contactId`, `closeDate`, `source`.
- Custom values: `customValues.<key>`, where key is a lower-case identifier.

A transition rule is bounded: at most 12 required fields and 20 checklist items. Checklist IDs must be unique, stable identifiers. Checklist titles are plain text. Unsupported fields and malformed rules are rejected at write time.

Legacy stages without `transitionRules` remain valid and behave as having no extra transition requirements. Existing stages retain their configured probability; invalid values are normalized into the 0–100 range.

## Transition contract

For a stage change:
1. Resolve the destination pipeline within the active agency/location.
2. For deal creation, resolve the explicitly requested stage or default to the pipeline's first stage. For a stage change, resolve the requested destination stage.
3. Resolve the destination stage's transition rules.
4. Evaluate required fields against the proposed opportunity state (existing state merged with the proposed patch).
5. Validate the caller's completed checklist IDs against the configured checklist. Unknown IDs do not count.
6. If requirements are unmet, return HTTP 409 with `PIPELINE_STAGE_REQUIREMENTS_NOT_MET`, the destination stage, missing fields and incomplete checklist items. Do not update the opportunity, emit a stage-change workflow event or dispatch an integration event.
7. If requirements pass, persist the opportunity and append a bounded transition evidence record to its existing `customValues`. Then emit the existing opportunity-stage event exactly once through the current route behavior.

The in-memory development path and PostgreSQL TenantTx path must apply the same rule contract. If a pipeline is not persisted (the legacy `default` demo pipeline), preserve its existing behavior. When a persisted pipeline is present, an unknown destination stage is rejected.

## Persistence

Add a forward-only migration that adds a non-null JSONB `transition_rules` column to `pipeline_stages`, with an empty rules object as the default. Do not modify existing migrations. Continue to keep the pipeline stages aggregate JSON in sync with the normalized stage table.

The transition evidence is stored as a bounded array under the reserved `customValues._operzaStageTransitionEvidence` key. Client-supplied values for this reserved key are discarded; only the API creates evidence.

## Forecasting

For every open opportunity:

`weightedValue = opportunity.value × destinationStage.probability / 100`

Display raw open pipeline and weighted forecast as separate figures. Show each configured stage probability beside the stage total. If the demo/default pipeline or a stage has no configured probability, show that it is unconfigured rather than displaying an invented percentage or weighted amount. Do not estimate or silently derive stage probabilities from stage names.

## Security and consistency

- The active agency/location is resolved from the authenticated request context; never trust client-supplied tenant IDs.
- Pipeline and opportunity records continue to use their existing tenant-scoped repositories and TenantTx/RLS path.
- Stage rules are configuration, not permissions; they do not let a user bypass normal opportunity write permissions.
- A blocked creation or transition has no side effects.
- A creation request that omits the stage is evaluated against the first configured stage.
- Checklist evidence is an operator attestation, not cryptographic proof that an external meeting or action happened.
- No outbound email/SMS/WhatsApp provider is invoked by this capability.

## UI

The Opportunities page exposes a Pipeline Blueprint editor with stage selection, stage probability, comma-separated required field identifiers and a one-item-per-line mandatory checklist. On a blocked drag/drop transition, a transition dialog renders field inputs and checklist acknowledgements; a successful submit retries the same destination transition.

## Acceptance criteria

- [ ] Required core fields and custom values are detected when blank.
- [ ] Required checklist acknowledgements are enforced.
- [ ] Unknown checklist IDs cannot satisfy requirements.
- [ ] Invalid rule schemas are rejected, not silently accepted.
- [ ] Both memory and PostgreSQL-backed paths enforce the same contract.
- [ ] A failed transition leaves the opportunity stage unchanged and emits no stage-change event.
- [ ] Successful transitions append bounded evidence and preserve prior evidence.
- [ ] UI can configure per-stage probability and transition rules.
- [ ] UI can resolve failed drag/drop transitions without leaving the board.
- [ ] Weighted forecast is calculated from stage probability.
- [ ] Existing pipelines without blueprint rules remain backward compatible.
- [ ] Tenant isolation remains covered by existing API and repository tests.

## Deferred

Manual-first sales cadences, automatic unenrollment on reply/meeting/opt-out, workflow map, full CRM activity graph and more provider adapters are separate deliverables. They require their own designs, durable enrollment state and verified event/provider adapters; they are not bundled into this change.
