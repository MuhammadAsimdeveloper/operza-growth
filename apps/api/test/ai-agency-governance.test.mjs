import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAi2Routes } from '../routes/ai2.mjs';

function makeContext(method, pathname, body = {}) {
  const result = { status: null, body: null };
  return {
    result,
    ctx: {
      method,
      pathname,
      actor: {
        user: { id: 'owner-1', role: 'owner' },
        membership: { role: 'owner', status: 'active' },
        permissions: ['ai:read', 'ai:governance:manage', 'ai:agents:manage']
      },
      agency: { id: 'agency-1' },
      activeLocation: { id: 'location-1' },
      pgPool: null,
      readBody: async () => body,
      sendJson(_res, status, payload) {
        result.status = status;
        result.body = payload;
      },
      auditLog() {}
    }
  };
}

function poolForUsage() {
  const calls = [];
  const saved = {
    monthly_budget_microcents: '200000000',
    alert_threshold_percent: 85,
    hard_limit: true,
    updated_by: 'owner-1',
    updated_at: '2026-12-17T00:00:00.000Z'
  };
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('set_config')) return { rows: [] };
      if (sql.includes('INSERT INTO ai_agency_ai_budgets')) {
        saved.monthly_budget_microcents = String(params[1]);
        saved.alert_threshold_percent = params[2];
        saved.hard_limit = params[3];
        saved.updated_by = params[4];
        return { rows: [] };
      }
      if (sql.includes('FROM ai_agency_ai_budgets')) return { rows: [{ ...saved }] };
      if (sql.includes('FROM ai_agency_usage_monthly')) {
        return { rows: [{
          month_start: '2026-12-01',
          input_tokens: '100',
          output_tokens: '50',
          embedding_tokens: '0',
          voice_seconds: '0',
          cost_microcents: '50000000',
          events: '3'
        }] };
      }
      throw new Error('Unexpected SQL: ' + sql);
    },
    release() {}
  };
  return { calls, connect: async () => client };
}

test('AI usage endpoint returns durable agency-wide monthly usage', async () => {
  const { ctx, result } = makeContext('GET', '/api/ai/v2/usage');
  ctx.pgPool = poolForUsage();
  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  assert.equal(result.body.governance.monthlyBudgetMicrocents, 200000000);
  assert.equal(result.body.governance.spentMicrocents, 50000000);
  assert.equal(result.body.governance.remainingMicrocents, 150000000);
  assert.equal(result.body.governance.events, 3);
  assert.equal(result.body.persistence.scope, 'agency');
});

test('AI budget endpoint persists the monthly allowance and applies it to runtime governance', async () => {
  const { ctx, result } = makeContext('PUT', '/api/ai/v2/budget', {
    monthlyBudgetMicrocents: 125000000,
    alertThresholdPercent: 90,
    hardLimit: false
  });
  const pool = poolForUsage();
  ctx.pgPool = pool;
  const applied = [];
  ctx.costGovernance = {
    setTenantMonthlyBudget(value) { applied.push(value); }
  };
  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  const write = pool.calls.find((call) => call.sql.includes('INSERT INTO ai_agency_ai_budgets'));
  assert.deepEqual(write.params, ['agency-1', 125000000, 90, false, 'owner-1']);
  assert.deepEqual(applied, [{
    agencyId: 'agency-1',
    locationId: 'location-1',
    budgetMicrocents: Number.MAX_SAFE_INTEGER
  }]);
  assert.equal(result.body.governance.monthlyBudgetMicrocents, 125000000);
  assert.equal(result.body.governance.hardLimit, false);
});

test('AI budget mutation requires the explicit governance permission', async () => {
  const { ctx, result } = makeContext('PUT', '/api/ai/v2/budget', {
    monthlyBudgetMicrocents: 100000000
  });
  ctx.pgPool = poolForUsage();
  ctx.actor.permissions = ['ai:read'];
  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'FORBIDDEN');
});


test('saved-agent execution is blocked when a durable agency hard limit is reached', async () => {
  const { ctx, result } = makeContext('POST', '/api/ai/v2/agents/agent-1/run', {
    messages: [{ role: 'user', content: 'Summarise recent leads.' }]
  });
  let createdRun = false;
  const client = {
    async query(sql) {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.includes('set_config')) return { rows: [] };
      if (sql.includes('SELECT * FROM ai_agents')) {
        return { rows: [{
          id: 'agent-1',
          name: 'Lead researcher',
          provider: 'local_embedded',
          model: 'operza-deterministic-v1',
          status: 'active'
        }] };
      }
      if (sql.includes('FROM ai_agency_ai_budgets')) {
        return { rows: [{
          monthly_budget_microcents: '50000000',
          alert_threshold_percent: 80,
          hard_limit: true
        }] };
      }
      if (sql.includes('FROM ai_agency_usage_monthly')) {
        return { rows: [{
          month_start: '2026-12-01',
          cost_microcents: '50000000',
          input_tokens: '1000',
          output_tokens: '500',
          embedding_tokens: '0',
          voice_seconds: '0',
          events: '20'
        }] };
      }
      if (sql.includes('INSERT INTO ai_runs')) createdRun = true;
      return { rows: [] };
    },
    release() {}
  };
  ctx.pgPool = { connect: async () => client };
  ctx.runtime = { runAgent: async () => { throw new Error('Runtime must not start'); } };

  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 402);
  assert.equal(result.body.code, 'AI_BUDGET_EXCEEDED');
  assert.equal(createdRun, false);
});
