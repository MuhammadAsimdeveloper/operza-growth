import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWorkflowsRoutes } from '../routes/workflows.mjs';

function makeExchange({ method, path, body = {} }) {
  const result = { status: null, body: null };
  const req = { method, url: path, headers: { host: 'localhost' } };
  const res = {
    writeHead(status) { result.status = status; },
    end(payload) { result.body = payload ? JSON.parse(payload) : null; }
  };
  const url = new URL(path, 'http://localhost');
  const ctx = {
    method,
    pathname: url.pathname,
    url,
    readBody: async () => body,
    sendJson(_res, status, payload) { result.status = status; result.body = payload; },
    state: { records: { workflows: [] } },
    saveState: async () => {},
    auditLog() {},
    broadcast() {},
    actor: {
      id: 'user-1',
      user: { id: 'user-1', role: 'owner' },
      membership: { role: 'owner', status: 'active' },
      role: 'owner',
      permissions: ['workflows:read', 'workflows:write']
    },
    agency: { id: 'agency-1' },
    activeLocation: { id: 'location-1' },
    pgPool: null
  };
  return { req, res, ctx, result };
}

const workflowPackage = {
  format: 'operza.workflow',
  version: 1,
  exportedAt: '2026-12-17T00:00:00.000Z',
  workflow: {
    id: 'source-workflow-id',
    name: 'Lead onboarding',
    status: 'published',
    trigger: { kind: 'form', detail: 'lead_capture' },
    actions: [
      { id: 'source-node-1', kind: 'tag', label: 'Add qualified tag', config: { tag: 'qualified' } }
    ],
    enrolled: 12,
    completed: 8
  }
};

test('workflow package import creates a new draft with fresh IDs and zero historical counters', async () => {
  const { req, res, ctx, result } = makeExchange({
    method: 'POST',
    path: '/api/workflows/import',
    body: { package: workflowPackage }
  });
  assert.equal(await handleWorkflowsRoutes(req, res, ctx), true);
  assert.equal(result.status, 201);
  assert.equal(result.body.importedAs, 'draft');
  assert.equal(result.body.workflow.status, 'draft');
  assert.equal(result.body.workflow.name, 'Lead onboarding');
  assert.equal(result.body.workflow.enrolled, 0);
  assert.equal(result.body.workflow.completed, 0);
  assert.notEqual(result.body.workflow.id, 'source-workflow-id');
  assert.notEqual(result.body.workflow.actions[0].id, 'source-node-1');
});

test('workflow package export uses tenant-scoped workspace records', async () => {
  const { req, res, ctx, result } = makeExchange({
    method: 'POST',
    path: '/api/workflows/import',
    body: { package: workflowPackage }
  });
  await handleWorkflowsRoutes(req, res, ctx);
  const workflowId = result.body.workflow.id;

  const exported = makeExchange({
    method: 'GET',
    path: '/api/workflows/' + encodeURIComponent(workflowId) + '/export'
  });
  exported.ctx.state = ctx.state;
  assert.equal(await handleWorkflowsRoutes(exported.req, exported.res, exported.ctx), true);
  assert.equal(exported.result.status, 200);
  assert.equal(exported.result.body.package.format, 'operza.workflow');
  assert.equal(exported.result.body.package.workflow.name, 'Lead onboarding');
  assert.equal(exported.result.body.package.workflow.actions[0].kind, 'tag');
  assert.equal(JSON.stringify(exported.result.body.package).includes('agency-1'), false);
});

test('workflow export does not reveal another tenant workflow', async () => {
  const { req, res, ctx, result } = makeExchange({
    method: 'GET',
    path: '/api/workflows/foreign-workflow/export'
  });
  ctx.state.records.workflows.push({
    id: 'foreign-workflow',
    agencyId: 'other-agency',
    locationId: 'other-location',
    name: 'Private workflow',
    status: 'draft',
    trigger: { kind: 'form' },
    actions: []
  });
  assert.equal(await handleWorkflowsRoutes(req, res, ctx), true);
  assert.equal(result.status, 404);
  assert.equal(result.body.code, 'WORKFLOW_NOT_FOUND');
});

test('workflow package import rejects credential-bearing payloads', async () => {
  const unsafe = structuredClone(workflowPackage);
  unsafe.workflow.actions[0].config.api_key = 'do-not-import';
  const { req, res, ctx, result } = makeExchange({
    method: 'POST',
    path: '/api/workflows/import',
    body: { package: unsafe }
  });
  assert.equal(await handleWorkflowsRoutes(req, res, ctx), true);
  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'CREDENTIAL_FIELD');
  assert.equal(ctx.state.records.workflows.length, 0);
});
