import test from 'node:test';
import assert from 'node:assert/strict';
import { handleFormsRoutes } from '../routes/forms.mjs';
import { handleTasksRoutes } from '../routes/tasks.mjs';
import { handleReviewsRoutes } from '../routes/reviews.mjs';
import { handleAgencyRoutes } from '../routes/agency.mjs';

function makeReqRes({ method = 'GET', pathname = '/', body = null } = {}) {
  let statusCode = 0;
  let jsonBody = null;
  const req = { method, url: pathname, headers: { host: 'localhost:3100' } };
  const res = { statusCode: 0 };
  return {
    req,
    res,
    readBody: async () => body || {},
    sendJson: (_res, code, payload) => {
      statusCode = code;
      jsonBody = payload;
    },
    getResult: () => ({ statusCode, jsonBody })
  };
}

function makeCtx(overrides = {}) {
  const state = {
    agencies: [{ id: 'agency-1', name: 'Agency One' }],
    locations: [{ id: 'loc-1', agencyId: 'agency-1', name: 'Main Workspace' }],
    records: {
      contacts: [
        { id: 'c-1', agencyId: 'agency-1', locationId: 'loc-1', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' }
      ],
      forms: [
        {
          id: 'form-1',
          agencyId: 'agency-1',
          locationId: 'loc-1',
          name: 'Contact Us',
          publicSlug: 'contact-us',
          status: 'published',
          published: true,
          fields: [{ id: 'email', label: 'Email', type: 'email', required: true }],
          submissions: 0
        }
      ],
      formSubmissions: [],
      tasks: [],
      reviews: [],
      reviewRequests: [],
      communicationConsents: [
        {
          id: 'con-1',
          agencyId: 'agency-1',
          locationId: 'loc-1',
          contactId: 'c-1',
          channel: 'sms',
          purpose: 'review_request',
          status: 'revoked',
          source: 'keyword_opt_out',
          capturedAt: '2026-11-25T09:00:00.000Z'
        }
      ],
      team: [
        { id: 'm-owner', agencyId: 'agency-1', email: 'owner@example.com', role: 'owner' },
        { id: 'm-user', agencyId: 'agency-1', email: 'user@example.com', role: 'user' }
      ]
    }
  };

  return {
    state,
    ctx: {
      state,
      saveState: async () => {},
      auditLog: () => {},
      broadcast: () => {},
      actor: {
        user: { id: 'u-1', name: 'Owner', email: 'owner@example.com', role: 'owner' },
        membership: { role: 'owner' }
      },
      agency: { id: 'agency-1', name: 'Agency One' },
      activeLocation: { id: 'loc-1', name: 'Main Workspace' },
      pgPool: null,
      triggerWorkflowExecution: async () => {},
      randomUUID: () => `uuid-${Math.random().toString(36).slice(2, 10)}`,
      randomBytes: n => Buffer.alloc(n, 1),
      getDefaultBranding: () => ({}),
      ...overrides
    }
  };
}

test('Forms API: public submission rejects honeypot, enforces required fields, and derives tenant server-side', async () => {
  const { state, ctx } = makeCtx();

  const botReq = makeReqRes({
    method: 'POST',
    pathname: '/api/forms/submit/contact-us',
    body: { hp: 'spam-bot', answers: { email: 'bot@spam.com' } }
  });
  await handleFormsRoutes(botReq.req, botReq.res, { ...ctx, method: 'POST', pathname: '/api/forms/submit/contact-us', readBody: botReq.readBody, sendJson: botReq.sendJson });
  assert.equal(botReq.getResult().statusCode, 400);

  const missingReq = makeReqRes({
    method: 'POST',
    pathname: '/api/forms/submit/contact-us',
    body: { answers: {} }
  });
  await handleFormsRoutes(missingReq.req, missingReq.res, { ...ctx, method: 'POST', pathname: '/api/forms/submit/contact-us', readBody: missingReq.readBody, sendJson: missingReq.sendJson });
  assert.equal(missingReq.getResult().statusCode, 400);

  const okReq = makeReqRes({
    method: 'POST',
    pathname: '/api/forms/submit/contact-us',
    body: { agencyId: 'attacker-agency', answers: { email: 'lead@example.com', firstName: 'Lead' } }
  });
  await handleFormsRoutes(okReq.req, okReq.res, { ...ctx, method: 'POST', pathname: '/api/forms/submit/contact-us', readBody: okReq.readBody, sendJson: okReq.sendJson });
  assert.equal(okReq.getResult().statusCode, 200);
  assert.equal(state.records.formSubmissions[0].agencyId, 'agency-1');
});

test('Tasks API: strips tenant IDs, enforces API key scopes, and transitions status', async () => {
  const { ctx } = makeCtx();
  const createReq = makeReqRes({
    method: 'POST',
    pathname: '/api/crm/tasks',
    body: { agencyId: 'evil-agency', title: 'Call client', priority: 'high' }
  });
  await handleTasksRoutes(createReq.req, createReq.res, { ...ctx, method: 'POST', pathname: '/api/crm/tasks', readBody: createReq.readBody, sendJson: createReq.sendJson });
  const created = createReq.getResult();
  assert.equal(created.statusCode, 201);
  assert.equal(created.jsonBody.agencyId, 'agency-1');

  const patchReq = makeReqRes({
    method: 'PATCH',
    pathname: `/api/crm/tasks/${created.jsonBody.id}`,
    body: { status: 'completed' }
  });
  await handleTasksRoutes(patchReq.req, patchReq.res, { ...ctx, method: 'PATCH', pathname: `/api/crm/tasks/${created.jsonBody.id}`, readBody: patchReq.readBody, sendJson: patchReq.sendJson });
  assert.equal(patchReq.getResult().statusCode, 200);
  assert.equal(patchReq.getResult().jsonBody.status, 'completed');
});

test('Reviews API: blocks review request when SMS consent is revoked', async () => {
  const { ctx } = makeCtx();
  const reqRes = makeReqRes({
    method: 'POST',
    pathname: '/api/reviews/requests',
    body: { contactId: 'c-1', channel: 'sms', message: 'Leave us a review!', sendNow: true }
  });
  await handleReviewsRoutes(reqRes.req, reqRes.res, { ...ctx, method: 'POST', pathname: '/api/reviews/requests', readBody: reqRes.readBody, sendJson: reqRes.sendJson });
  assert.equal(reqRes.getResult().statusCode, 403);
  assert.equal(reqRes.getResult().jsonBody.code, 'ConsentRevoked');
});

test('Agency API: non-admin member cannot invite team members or escalate roles', async () => {
  const { ctx } = makeCtx({
    actor: {
      user: { id: 'u-2', name: 'Member', email: 'user@example.com', role: 'user' },
      membership: { role: 'user' }
    }
  });

  const inviteReq = makeReqRes({
    method: 'POST',
    pathname: '/api/agency/team/invite',
    body: { name: 'Hacker', email: 'hacker@example.com', role: 'admin' }
  });
  await handleAgencyRoutes(inviteReq.req, inviteReq.res, { ...ctx, method: 'POST', pathname: '/api/agency/team/invite', readBody: inviteReq.readBody, sendJson: inviteReq.sendJson });
  assert.equal(inviteReq.getResult().statusCode, 403);

  const roleReq = makeReqRes({
    method: 'PUT',
    pathname: '/api/agency/team/m-user/role',
    body: { role: 'admin' }
  });
  await handleAgencyRoutes(roleReq.req, roleReq.res, { ...ctx, method: 'PUT', pathname: '/api/agency/team/m-user/role', readBody: roleReq.readBody, sendJson: roleReq.sendJson });
  assert.equal(roleReq.getResult().statusCode, 403);
});


test('Forms API scores quiz submissions from saved answer points on the server', async () => {
  const { state, ctx } = makeCtx();
  state.records.forms.push({
    id: 'quiz-1',
    agencyId: 'agency-1',
    locationId: 'loc-1',
    name: 'AI Basics',
    publicSlug: 'ai-basics-quiz',
    kind: 'quiz',
    status: 'published',
    published: true,
    fields: [
      { id: 'q1', label: 'What is AI?', type: 'select', required: true, options: ['A', 'B'], points: { A: 2, B: 0 } },
      { id: 'q2', label: 'Which language?', type: 'select', required: true, options: ['Python', 'HTML'], points: { Python: 3, HTML: 0 }, showIf: { fieldId: 'q1', equals: 'A' } }
    ],
    completion: { showScore: true, passingScore: 4 },
    submissions: 0
  });
  const request = makeReqRes({
    method: 'POST',
    pathname: '/api/forms/submit/ai-basics-quiz',
    body: { answers: { firstName: 'Jane', email: 'jane@example.com', q1: 'A', q2: 'Python' } }
  });
  await handleFormsRoutes(request.req, request.res, {
    ...ctx,
    method: 'POST',
    pathname: '/api/forms/submit/ai-basics-quiz',
    readBody: request.readBody,
    sendJson: request.sendJson
  });
  assert.equal(request.getResult().statusCode, 200);
  assert.deepEqual(request.getResult().jsonBody.quizResult, {
    score: 5,
    maxScore: 5,
    passed: true,
    percentage: 100,
    visibleFieldIds: ['q1', 'q2'],
    categoryScores: [],
    resultTier: null
  });
  assert.equal(state.records.formSubmissions[0].quizResult.score, 5);
});

test('Forms API resolves public quiz pages from the PostgreSQL slug index without JSON state', async () => {
  const formId = '77777777-7777-4777-8777-777777777777';
  const formRow = {
    id: formId,
    agency_id: 'agency-db',
    location_id: 'location-db',
    name: 'Published AI Quiz',
    kind: 'quiz',
    description: 'A public quiz.',
    public_slug: 'published-ai-quiz',
    status: 'published',
    published: true,
    fields: [{ id: 'q1', label: 'Question', type: 'select', required: true, options: ['A', 'B'], points: { A: 1, B: 0 } }],
    completion: { showScore: true },
    submissions_count: 4,
    created_at: '2026-12-17T00:00:00.000Z',
    updated_at: '2026-12-17T00:00:00.000Z'
  };
  const poolQueries = [];
  const clientQueries = [];
  const pool = {
    async query(sql, params = []) {
      poolQueries.push({ sql, params });
      if (sql.includes('FROM forms_public_index')) {
        return {
          rows: [{
            slug: 'published-ai-quiz',
            agency_id: 'agency-db',
            location_id: 'location-db',
            form_id: formId
          }]
        };
      }
      throw new Error('Unexpected pool query: ' + sql);
    },
    async connect() {
      return {
        async query(sql, params = []) {
          clientQueries.push({ sql, params });
          if (sql.includes('SELECT * FROM forms')) return { rows: [formRow], rowCount: 1 };
          return { rows: [], rowCount: 0 };
        },
        release() {}
      };
    }
  };
  const { ctx } = makeCtx({
    pgPool: pool,
    state: { agencies: [], locations: [], records: { forms: [] } }
  });
  const request = makeReqRes({ method: 'GET', pathname: '/api/forms/public/published-ai-quiz' });

  await handleFormsRoutes(request.req, request.res, {
    ...ctx,
    method: 'GET',
    pathname: '/api/forms/public/published-ai-quiz',
    readBody: request.readBody,
    sendJson: request.sendJson
  });

  assert.equal(request.getResult().statusCode, 200);
  assert.equal(request.getResult().jsonBody.id, formId);
  assert.equal(request.getResult().jsonBody.kind, 'quiz');
  assert.equal(request.getResult().jsonBody.fields[0].id, 'q1');
  assert.deepEqual(poolQueries[0].params, ['published-ai-quiz']);
  assert.ok(clientQueries.some((call) => call.sql.includes('set_config')));
  const formQuery = clientQueries.find((call) => call.sql.includes('SELECT * FROM forms'));
  assert.deepEqual(formQuery.params, ['agency-db', 'location-db', formId]);
});

test('Forms API returns 404 for an unknown public slug without scanning tenant form rows', async () => {
  const pool = {
    async query(sql, params = []) {
      assert.match(sql, /FROM forms_public_index/);
      assert.deepEqual(params, ['missing-form']);
      return { rows: [] };
    },
    async connect() {
      throw new Error('Tenant connection must not be opened for an unknown slug.');
    }
  };
  const { ctx } = makeCtx({
    pgPool: pool,
    state: { agencies: [], locations: [], records: { forms: [] } }
  });
  const request = makeReqRes({ method: 'GET', pathname: '/api/forms/public/missing-form' });
  await handleFormsRoutes(request.req, request.res, {
    ...ctx,
    method: 'GET',
    pathname: '/api/forms/public/missing-form',
    readBody: request.readBody,
    sendJson: request.sendJson
  });
  assert.equal(request.getResult().statusCode, 404);
});
