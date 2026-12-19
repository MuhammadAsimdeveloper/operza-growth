import test from 'node:test';
import assert from 'node:assert/strict';
import { handleOpportunitiesRoutes } from '../routes/opportunities.mjs';

function createMockHttpExchange({ method, url, body = null, headers = {} }) {
  const req = {
    method,
    url,
    headers: {
      host: 'localhost:4005',
      ...headers
    }
  };

  let statusCode = 200;
  let responseHeaders = {};
  let responseData = null;

  const res = {
    headersSent: false,
    writeHead(code, headers = {}) {
      statusCode = code;
      responseHeaders = { ...responseHeaders, ...headers };
      this.headersSent = true;
    },
    end(chunk) {
      if (chunk) {
        responseData = chunk;
      }
      this.headersSent = true;
    }
  };

  const sendJson = (response, status, payload) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(payload));
  };

  const readBody = async () => body || {};

  return { req, res, sendJson, readBody, getResult: () => ({ status: statusCode, body: responseData ? JSON.parse(responseData) : null }) };
}

test('Opportunities API — Comprehensive HTTP contract, validation & tenant isolation', async () => {
  const agencyId = '11111111-1111-4111-8111-111111111111';
  const locationId = '22222222-2222-4222-8222-222222222222';
  const foreignAgencyId = '99999999-9999-4999-8999-999999999999';

  const state = {
    records: {
      pipelines: [{
        id: 'p-1',
        agencyId,
        locationId,
        status: 'active',
        stages: [
          { id: 'lead', name: 'Lead', probability: 15, transitionRules: { requiredFields: [], checklist: [] } },
          { id: 'proposal', name: 'Proposal', probability: 60, transitionRules: { requiredFields: [], checklist: [] } }
        ]
      }],
      opportunities: []
    }
  };

  let workflowTriggered = null;
  let zapierEvent = null;

  const baseCtx = {
    state,
    saveState: async () => {},
    auditLog: () => {},
    broadcast: () => {},
    actor: { user: { id: 'user-1', role: 'owner' } },
    agency: { id: agencyId },
    activeLocation: { id: locationId },
    triggerWorkflowExecution: async (evt) => { workflowTriggered = evt; },
    dispatchZapierEvent: async (evt) => { zapierEvent = evt; },
    pgPool: null // testing zero-config fallback first
  };

  // 1. Create opportunity with ID injection attempt (should strip agencyId / locationId)
  {
    const exchange = createMockHttpExchange({
      method: 'POST',
      url: '/api/crm/opportunities',
      body: {
        id: 'injected-id',
        agencyId: foreignAgencyId,
        locationId: 'foreign-loc',
        name: 'Big Enterprise Deal',
        value: 75000,
        pipelineId: 'p-1',
        stageId: 'lead',
        stage: 'lead'
      }
    });

    const handled = await handleOpportunitiesRoutes(exchange.req, exchange.res, {
      ...baseCtx,
      pathname: '/api/crm/opportunities',
      method: 'POST',
      readBody: exchange.readBody,
      sendJson: exchange.sendJson
    });

    assert.equal(handled, true);
    const result = exchange.getResult();
    assert.equal(result.status, 201);
    assert.equal(result.body.name, 'Big Enterprise Deal');
    assert.equal(result.body.value, 75000);
    assert.equal(result.body.agencyId, agencyId, 'Agency ID must be forced from session');
    assert.equal(result.body.locationId, locationId, 'Location ID must be forced from session');
  }

  // 2. List opportunities (wire-compatible format with data and pagination)
  {
    const exchange = createMockHttpExchange({
      method: 'GET',
      url: '/api/crm/opportunities?search=Enterprise'
    });

    const handled = await handleOpportunitiesRoutes(exchange.req, exchange.res, {
      ...baseCtx,
      pathname: '/api/crm/opportunities',
      method: 'GET',
      readBody: exchange.readBody,
      sendJson: exchange.sendJson
    });

    assert.equal(handled, true);
    const result = exchange.getResult();
    assert.equal(result.status, 200);
    assert.ok(Array.isArray(result.body.data));
    assert.equal(result.body.data.length, 1);
    assert.equal(result.body.pagination.total, 1);
  }

  // 3. Stage move triggers workflow and zapier event
  {
    const created = state.records.opportunities[0];
    const exchange = createMockHttpExchange({
      method: 'PUT',
      url: `/api/crm/opportunities/${created.id}`,
      body: {
        stageId: 'proposal',
        stage: 'proposal',
        status: 'open'
      }
    });

    const handled = await handleOpportunitiesRoutes(exchange.req, exchange.res, {
      ...baseCtx,
      pathname: `/api/crm/opportunities/${created.id}`,
      method: 'PUT',
      readBody: exchange.readBody,
      sendJson: exchange.sendJson
    });

    assert.equal(handled, true);
    const result = exchange.getResult();
    assert.equal(result.status, 200);
    assert.equal(result.body.stageId, 'proposal');
    assert.ok(workflowTriggered, 'Stage move must trigger workflow execution');
    assert.equal(workflowTriggered.triggerType, 'opportunity_stage');
  }

  // 4. Cross-tenant isolation negative test
  {
    const created = state.records.opportunities[0];
    const foreignExchange = createMockHttpExchange({
      method: 'GET',
      url: `/api/crm/opportunities/${created.id}`
    });

    const handled = await handleOpportunitiesRoutes(foreignExchange.req, foreignExchange.res, {
      ...baseCtx,
      agency: { id: foreignAgencyId },
      activeLocation: { id: 'loc-other' },
      pathname: `/api/crm/opportunities/${created.id}`,
      method: 'GET',
      readBody: foreignExchange.readBody,
      sendJson: foreignExchange.sendJson
    });

    assert.equal(handled, true);
    const result = foreignExchange.getResult();
    assert.equal(result.status, 404, 'Foreign tenant must receive 404 for existing opportunity');
  }
});

test('Pipeline Blueprints block incomplete stage moves and record evidence only after a valid transition', async () => {
  const agencyId = '11111111-1111-4111-8111-111111111111';
  const locationId = '22222222-2222-4222-8222-222222222222';
  const state = {
    records: {
      pipelines: [{
        id: 'p-blueprint',
        agencyId,
        locationId,
        status: 'active',
        stages: [
          { id: 'lead', name: 'Lead', probability: 15, transitionRules: { requiredFields: [], checklist: [] } },
          {
            id: 'proposal',
            name: 'Proposal',
            probability: 70,
            transitionRules: {
              requiredFields: ['contactId', 'customValues.discovery_notes'],
              checklist: [{ id: 'discovery-done', title: 'Discovery completed', required: true }]
            }
          }
        ]
      }],
      opportunities: [{
        id: 'opp-blueprint-1',
        agencyId,
        locationId,
        pipelineId: 'p-blueprint',
        stageId: 'lead',
        stage: 'Lead',
        name: 'Acme expansion',
        value: 2500,
        status: 'open',
        customValues: {}
      }]
    }
  };
  const workflowEvents = [];
  const zapierEvents = [];
  const baseCtx = {
    state,
    saveState: async () => {},
    auditLog: () => {},
    broadcast: () => {},
    actor: { user: { id: 'user-1', role: 'owner' } },
    agency: { id: agencyId },
    activeLocation: { id: locationId },
    triggerWorkflowExecution: async (event) => { workflowEvents.push(event); },
    dispatchZapierEvent: async (event) => { zapierEvents.push(event); },
    pgPool: null
  };
  const dealId = 'opp-blueprint-1';

  const blocked = createMockHttpExchange({
    method: 'PUT',
    url: `/api/crm/opportunities/${dealId}`,
    body: { stageId: 'proposal', stage: 'Proposal' }
  });
  await handleOpportunitiesRoutes(blocked.req, blocked.res, {
    ...baseCtx,
    pathname: `/api/crm/opportunities/${dealId}`,
    method: 'PUT',
    readBody: blocked.readBody,
    sendJson: blocked.sendJson
  });
  const blockedResult = blocked.getResult();
  assert.equal(blockedResult.status, 409);
  assert.equal(blockedResult.body.code, 'PIPELINE_STAGE_REQUIREMENTS_NOT_MET');
  assert.deepEqual(blockedResult.body.details.missingFields, ['contactId', 'customValues.discovery_notes']);
  assert.deepEqual(blockedResult.body.details.missingChecklist, [
    { id: 'discovery-done', title: 'Discovery completed' }
  ]);
  assert.equal(state.records.opportunities[0].stageId, 'lead', 'A blocked transition must not mutate the deal');
  assert.equal(workflowEvents.length, 0, 'A blocked transition must not trigger a workflow');
  assert.equal(zapierEvents.length, 0, 'A blocked transition must not dispatch an integration event');

  const approved = createMockHttpExchange({
    method: 'PUT',
    url: `/api/crm/opportunities/${dealId}`,
    body: {
      stageId: 'Proposal',
      stage: 'Proposal',
      contactId: 'contact-1',
      customValues: {
        discovery_notes: 'Buyer pain and budget confirmed',
        _operzaStageTransitionEvidence: [{ actorId: 'spoofed-client' }]
      },
      completedChecklist: ['discovery-done', 'not-configured']
    }
  });
  await handleOpportunitiesRoutes(approved.req, approved.res, {
    ...baseCtx,
    pathname: `/api/crm/opportunities/${dealId}`,
    method: 'PUT',
    readBody: approved.readBody,
    sendJson: approved.sendJson
  });
  const approvedResult = approved.getResult();
  assert.equal(approvedResult.status, 200);
  assert.equal(approvedResult.body.stageId, 'proposal');
  assert.equal(approvedResult.body.customValues.discovery_notes, 'Buyer pain and budget confirmed');
  assert.deepEqual(approvedResult.body.customValues._operzaStageTransitionEvidence[0].completedChecklistIds, ['discovery-done']);
  assert.notEqual(approvedResult.body.customValues._operzaStageTransitionEvidence[0].actorId, 'spoofed-client');
  assert.equal(workflowEvents.length, 1, 'A successful transition triggers one workflow event');
  assert.equal(zapierEvents.length, 1, 'A successful transition dispatches one integration event');
});

test('Pipeline Blueprints also protect opportunity creation and fail closed for unknown UUID pipelines', async () => {
  const agencyId = '11111111-1111-4111-8111-111111111111';
  const locationId = '22222222-2222-4222-8222-222222222222';
  const pipelineId = 'p-blueprint';
  const state = {
    records: {
      pipelines: [{
        id: pipelineId,
        agencyId,
        locationId,
        stages: [{
          id: 'proposal',
          name: 'Proposal',
          probability: 65,
          transitionRules: { requiredFields: ['contactId'], checklist: [] }
        }]
      }],
      opportunities: []
    }
  };
  const workflowEvents = [];
  const baseCtx = {
    state,
    saveState: async () => {},
    auditLog: () => {},
    broadcast: () => {},
    actor: { user: { id: 'user-1', role: 'owner' } },
    agency: { id: agencyId },
    activeLocation: { id: locationId },
    triggerWorkflowExecution: async (event) => { workflowEvents.push(event); },
    dispatchZapierEvent: async () => {},
    pgPool: null
  };

  const createBlocked = createMockHttpExchange({
    method: 'POST',
    url: '/api/crm/opportunities',
    body: { id: 'client-selected-id', name: 'Acme Proposal', pipelineId, value: 5000 }
  });
  await handleOpportunitiesRoutes(createBlocked.req, createBlocked.res, {
    ...baseCtx,
    pathname: '/api/crm/opportunities',
    method: 'POST',
    readBody: createBlocked.readBody,
    sendJson: createBlocked.sendJson
  });
  assert.equal(createBlocked.getResult().status, 409);
  assert.equal(createBlocked.getResult().body.code, 'PIPELINE_STAGE_REQUIREMENTS_NOT_MET');
  assert.equal(state.records.opportunities.length, 0);
  assert.equal(workflowEvents.length, 0);

  const unknownPipeline = '33333333-3333-4333-8333-333333333333';
  state.records.opportunities.push({
    id: 'deal-existing',
    agencyId,
    locationId,
    pipelineId: unknownPipeline,
    stageId: 'initial',
    name: 'Legacy',
    status: 'open',
    value: 10,
    customValues: {}
  });
  const unknownPipelineMove = createMockHttpExchange({
    method: 'PUT',
    url: '/api/crm/opportunities/deal-existing',
    body: { stageId: 'some-stage' }
  });
  await handleOpportunitiesRoutes(unknownPipelineMove.req, unknownPipelineMove.res, {
    ...baseCtx,
    pathname: '/api/crm/opportunities/deal-existing',
    method: 'PUT',
    readBody: unknownPipelineMove.readBody,
    sendJson: unknownPipelineMove.sendJson
  });
  assert.equal(unknownPipelineMove.getResult().status, 404);
  assert.equal(unknownPipelineMove.getResult().body.code, 'PIPELINE_NOT_FOUND');
  assert.equal(state.records.opportunities[0].stageId, 'initial');
});

test('Pipeline transition evidence cannot be forged or erased by an ordinary opportunity update', async () => {
  const agencyId = '11111111-1111-4111-8111-111111111111';
  const locationId = '22222222-2222-4222-8222-222222222222';
  const trustedEvidence = [{
    fromStageId: 'lead',
    toStageId: 'qualified',
    actorId: 'trusted-operator',
    completedAt: '2026-12-19T10:00:00.000Z',
    completedChecklistIds: []
  }];
  const state = {
    records: {
      pipelines: [],
      opportunities: [{
        id: 'opp-evidence-1',
        agencyId,
        locationId,
        pipelineId: 'default',
        stageId: 'lead',
        stage: 'Lead',
        name: 'Evidence preservation',
        value: 100,
        status: 'open',
        customValues: { _operzaStageTransitionEvidence: trustedEvidence, existing_note: 'keep this' }
      }]
    }
  };
  const exchange = createMockHttpExchange({
    method: 'PUT',
    url: '/api/crm/opportunities/opp-evidence-1',
    body: {
      customValues: {
        new_note: 'ordinary user field edit',
        _operzaStageTransitionEvidence: [{ actorId: 'attacker' }]
      }
    }
  });
  await handleOpportunitiesRoutes(exchange.req, exchange.res, {
    state,
    saveState: async () => {},
    auditLog: () => {},
    broadcast: () => {},
    actor: { user: { id: 'user-1', role: 'owner' } },
    agency: { id: agencyId },
    activeLocation: { id: locationId },
    pgPool: null,
    pathname: '/api/crm/opportunities/opp-evidence-1',
    method: 'PUT',
    readBody: exchange.readBody,
    sendJson: exchange.sendJson
  });
  const result = exchange.getResult();
  assert.equal(result.status, 200);
  assert.equal(result.body.customValues.new_note, 'ordinary user field edit');
  assert.equal(result.body.customValues.existing_note, 'keep this');
  assert.deepEqual(result.body.customValues._operzaStageTransitionEvidence, trustedEvidence);
});
