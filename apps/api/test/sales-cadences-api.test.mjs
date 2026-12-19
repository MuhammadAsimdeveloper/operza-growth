import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSalesCadenceRoutes } from '../routes/sales-cadences.mjs';

function exchange({ method, pathname, body = null, query = '' }) {
  let statusCode = 0;
  let response = null;
  const req = { method, url: pathname + query, headers: { host: 'localhost:4000' } };
  const res = {};
  return {
    req,
    res,
    readBody: async () => body || {},
    sendJson: (_res, code, payload) => { statusCode = code; response = payload; },
    getResult: () => ({ statusCode, body: response })
  };
}

function makeContext() {
  const state = {
    records: {
      contacts: [
        { id: 'contact-1', agencyId: 'agency-1', locationId: 'loc-1', firstName: 'Ava', lastName: 'Khan' }
      ],
      opportunities: [
        { id: 'deal-1', agencyId: 'agency-1', locationId: 'loc-1', contactId: 'contact-1', name: 'Renewal', status: 'open' }
      ],
      tasks: [],
      salesCadences: [],
      salesCadenceEnrollments: [],
      salesCadenceStepExecutions: [],
      salesCadenceEvents: []
    }
  };
  return {
    state,
    ctx: {
      state,
      saveState: async () => {},
      auditLog: () => {},
      broadcast: () => {},
      actor: { user: { id: 'operator-1', role: 'owner' } },
      agency: { id: 'agency-1' },
      activeLocation: { id: 'loc-1' },
      pgPool: null
    }
  };
}

test('Sales Cadences API creates a definition and rejects malformed steps', async () => {
  const { ctx, state } = makeContext();
  const invalid = exchange({
    method: 'POST',
    pathname: '/api/crm/cadences',
    body: { name: 'Bad', status: 'active', steps: [{ id: 'bad', type: 'whatsapp', title: 'Send WhatsApp' }] }
  });
  await handleSalesCadenceRoutes(invalid.req, invalid.res, {
    ...ctx, pathname: '/api/crm/cadences', method: 'POST',
    readBody: invalid.readBody, sendJson: invalid.sendJson
  });
  assert.equal(invalid.getResult().statusCode, 400);
  assert.equal(state.records.salesCadences.length, 0);

  const valid = exchange({
    method: 'POST',
    pathname: '/api/crm/cadences',
    body: {
      name: 'New lead follow-up',
      status: 'active',
      steps: [
        { id: 'call-1', type: 'call', title: 'Discovery call', delayDays: 0 },
        { id: 'email-1', type: 'email', title: 'Send recap', delayDays: 2 }
      ]
    }
  });
  await handleSalesCadenceRoutes(valid.req, valid.res, {
    ...ctx, pathname: '/api/crm/cadences', method: 'POST',
    readBody: valid.readBody, sendJson: valid.sendJson
  });
  assert.equal(valid.getResult().statusCode, 201);
  assert.equal(valid.getResult().body.steps.length, 2);
  assert.equal(state.records.salesCadences.length, 1);
});

test('enrollment creates linked human tasks with scheduled due dates and an audit timeline', async () => {
  const { ctx, state } = makeContext();
  const cadence = {
    id: 'cadence-1', agencyId: 'agency-1', locationId: 'loc-1',
    name: 'New lead follow-up', description: '', status: 'active',
    steps: [
      { id: 'call-1', type: 'call', title: 'Discovery call', instructions: 'Ask about budget', delayDays: 0, priority: 'high' },
      { id: 'email-1', type: 'email', title: 'Send recap', instructions: 'Use approved template', delayDays: 2, priority: 'medium' }
    ],
    exitConditions: { onReply: true, onAppointmentBooked: true, onDealClosed: true, onOptOut: true }
  };
  state.records.salesCadences.push(cadence);

  const ex = exchange({
    method: 'POST',
    pathname: '/api/crm/cadences/cadence-1/enrollments',
    body: { contactId: 'contact-1', opportunityId: 'deal-1', startAt: '2026-12-20T10:00:00.000Z' }
  });
  await handleSalesCadenceRoutes(ex.req, ex.res, {
    ...ctx, pathname: '/api/crm/cadences/cadence-1/enrollments', method: 'POST',
    readBody: ex.readBody, sendJson: ex.sendJson
  });

  const result = ex.getResult();
  assert.equal(result.statusCode, 201);
  assert.equal(result.body.tasks.length, 2);
  assert.equal(state.records.tasks.length, 2);
  assert.equal(result.body.tasks[0].title, 'Call: Discovery call — Ava Khan');
  assert.equal(result.body.tasks[0].cadenceEnrollmentId, result.body.enrollment.id);
  assert.equal(result.body.tasks[1].dueDate, '2026-12-22T10:00:00.000Z');
  assert.equal(state.records.salesCadenceEvents.filter(e => e.type === 'enrolled').length, 1);
  assert.equal(state.records.salesCadenceEvents.filter(e => e.type === 'step_task_created').length, 2);
});

test('duplicate active enrollment is rejected and stopping cancels remaining tasks', async () => {
  const { ctx, state } = makeContext();
  state.records.salesCadences.push({
    id: 'cadence-1', agencyId: 'agency-1', locationId: 'loc-1',
    name: 'Follow-up', description: '', status: 'active',
    steps: [{ id: 'call-1', type: 'call', title: 'Call', delayDays: 0, priority: 'medium' }],
    exitConditions: { onReply: true, onAppointmentBooked: true, onDealClosed: true, onOptOut: true }
  });

  const first = exchange({ method: 'POST', pathname: '/api/crm/cadences/cadence-1/enrollments', body: { contactId: 'contact-1' } });
  await handleSalesCadenceRoutes(first.req, first.res, { ...ctx, pathname: '/api/crm/cadences/cadence-1/enrollments', method: 'POST', readBody: first.readBody, sendJson: first.sendJson });
  assert.equal(first.getResult().statusCode, 201);

  const duplicate = exchange({ method: 'POST', pathname: '/api/crm/cadences/cadence-1/enrollments', body: { contactId: 'contact-1' } });
  await handleSalesCadenceRoutes(duplicate.req, duplicate.res, { ...ctx, pathname: '/api/crm/cadences/cadence-1/enrollments', method: 'POST', readBody: duplicate.readBody, sendJson: duplicate.sendJson });
  assert.equal(duplicate.getResult().statusCode, 409);

  const enrollmentId = first.getResult().body.enrollment.id;
  const stop = exchange({ method: 'PATCH', pathname: `/api/crm/cadence-enrollments/${enrollmentId}`, body: { status: 'stopped', reason: 'contact_replied' } });
  await handleSalesCadenceRoutes(stop.req, stop.res, { ...ctx, pathname: `/api/crm/cadence-enrollments/${enrollmentId}`, method: 'PATCH', readBody: stop.readBody, sendJson: stop.sendJson });
  assert.equal(stop.getResult().statusCode, 200);
  assert.equal(stop.getResult().body.status, 'stopped');
  assert.equal(state.records.tasks[0].status, 'cancelled');
});

test('pausing an enrolment temporarily cancels its tasks and resume restores only scheduled steps', async () => {
  const { ctx, state } = makeContext();
  state.records.salesCadences.push({
    id: 'cadence-1', agencyId: 'agency-1', locationId: 'loc-1',
    name: 'Follow-up', description: '', status: 'active',
    steps: [{ id: 'call-1', type: 'call', title: 'Call', delayDays: 0, priority: 'medium' }],
    exitConditions: { onReply: true, onAppointmentBooked: true, onDealClosed: true, onOptOut: true }
  });
  const create = exchange({
    method: 'POST', pathname: '/api/crm/cadences/cadence-1/enrollments',
    body: { contactId: 'contact-1' }
  });
  await handleSalesCadenceRoutes(create.req, create.res, {
    ...ctx, pathname: '/api/crm/cadences/cadence-1/enrollments', method: 'POST',
    readBody: create.readBody, sendJson: create.sendJson
  });
  const enrollmentId = create.getResult().body.enrollment.id;
  const task = state.records.tasks[0];

  for (const status of ['paused', 'active']) {
    const action = exchange({
      method: 'PATCH', pathname: '/api/crm/cadence-enrollments/' + enrollmentId,
      body: { status }
    });
    await handleSalesCadenceRoutes(action.req, action.res, {
      ...ctx, pathname: '/api/crm/cadence-enrollments/' + enrollmentId, method: 'PATCH',
      readBody: action.readBody, sendJson: action.sendJson
    });
    assert.equal(action.getResult().statusCode, 200);
    assert.equal(action.getResult().body.status, status);
    assert.equal(task.status, status === 'paused' ? 'cancelled' : 'pending');
  }
});

test('Sales Cadences API activates a draft and rejects unknown cadence IDs', async () => {
  const { ctx, state } = makeContext();
  state.records.salesCadences.push({
    id: 'cadence-1',
    agencyId: 'agency-1',
    locationId: 'loc-1',
    name: 'First response',
    description: '',
    status: 'draft',
    steps: [{ id: 'call-1', type: 'call', title: 'Call', delayDays: 0 }],
    exitConditions: { onReply: true, onAppointmentBooked: true, onDealClosed: true, onOptOut: true }
  });
  const activate = exchange({
    method: 'PATCH',
    pathname: '/api/crm/cadences/cadence-1',
    body: { status: 'active' }
  });
  await handleSalesCadenceRoutes(activate.req, activate.res, {
    ...ctx, pathname: '/api/crm/cadences/cadence-1', method: 'PATCH',
    readBody: activate.readBody, sendJson: activate.sendJson
  });
  assert.equal(activate.getResult().statusCode, 200);
  assert.equal(activate.getResult().body.status, 'active');

  const unknown = exchange({
    method: 'PATCH',
    pathname: '/api/crm/cadences/missing',
    body: { status: 'active' }
  });
  await handleSalesCadenceRoutes(unknown.req, unknown.res, {
    ...ctx, pathname: '/api/crm/cadences/missing', method: 'PATCH',
    readBody: unknown.readBody, sendJson: unknown.sendJson
  });
  assert.equal(unknown.getResult().statusCode, 404);
});

test('Sales Cadences rejects an invalid enrollment start date before creating tasks', async () => {
  const { ctx, state } = makeContext();
  state.records.salesCadences.push({
    id: 'cadence-1', agencyId: 'agency-1', locationId: 'loc-1',
    name: 'Follow-up', description: '', status: 'active',
    steps: [{ id: 'call-1', type: 'call', title: 'Call', delayDays: 0 }],
    exitConditions: { onReply: true, onAppointmentBooked: true, onDealClosed: true, onOptOut: true }
  });
  const invalid = exchange({
    method: 'POST',
    pathname: '/api/crm/cadences/cadence-1/enrollments',
    body: { contactId: 'contact-1', startAt: 'not-a-date' }
  });
  await handleSalesCadenceRoutes(invalid.req, invalid.res, {
    ...ctx, pathname: '/api/crm/cadences/cadence-1/enrollments', method: 'POST',
    readBody: invalid.readBody, sendJson: invalid.sendJson
  });
  assert.equal(invalid.getResult().statusCode, 400);
  assert.equal(invalid.getResult().body.code, 'INVALID_CADENCE_START_DATE');
  assert.equal(state.records.salesCadenceEnrollments.length, 0);
  assert.equal(state.records.tasks.length, 0);
});
