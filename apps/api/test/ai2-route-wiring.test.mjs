import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleAi2Routes } from '../routes/ai2.mjs';

function context(method, pathname, body = {}) {
  const result = { status: null, body: null };
  return {
    result,
    ctx: {
      method,
      pathname,
      actor: {
        user: { id: 'user-1', role: 'owner' },
        membership: { role: 'owner', status: 'active' },
        permissions: ['ai:read', 'ai:agents:manage', 'ai:memory:read', 'ai:governance:manage']
      },
      agency: { id: 'agency-1' },
      activeLocation: { id: 'location-1' },
      pgPool: null,
      readBody: async () => body,
      sendJson(_res, status, payload) {
        result.status = status;
        result.body = payload;
      },
      auditLog() {},
    },
  };
}

test('AI v2 agent reads report when durable PostgreSQL storage is unavailable', async () => {
  const { ctx, result } = context('GET', '/api/ai/v2/agents');
  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.agents, []);
  assert.equal(result.body.persistence.available, false);
  assert.equal(result.body.persistence.mode, 'json');
});

test('AI v2 agent writes fail closed when PostgreSQL persistence is unavailable', async () => {
  const { ctx, result } = context('POST', '/api/ai/v2/agents', { name: 'Support agent' });
  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 503);
  assert.equal(result.body.code, 'AI_STUDIO_STORAGE_UNAVAILABLE');
});

test('AI v2 run and memory writes fail closed without durable storage', async () => {
  for (const pathname of ['/api/ai/v2/runs', '/api/ai/v2/memories']) {
    const { ctx, result } = context('POST', pathname, { content: 'consented note' });
    assert.equal(await handleAi2Routes({}, {}, ctx), true);
    assert.equal(result.status, 503, pathname);
    assert.equal(result.body.code, 'AI_STUDIO_STORAGE_UNAVAILABLE', pathname);
  }
});

test('AI v2 route is registered by the main API server', async () => {
  const source = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(source, /import \{ handleAi2Routes \} from '\.\/routes\/ai2\.mjs'/);
  assert.match(source, /handleAi2Routes\(req, res/);
});


test('AI v2 executes a saved agent through the bounded runtime and persists the result', async () => {
  const agent = {
    id: 'agent-1',
    name: 'Workspace researcher',
    persona: 'research',
    system_prompt: 'Use only authorized workspace tools.',
    provider: 'local_embedded',
    model: 'operza-deterministic-v1',
    max_steps: 4,
    max_tokens_per_run: 512,
    allowed_tools: ['crm.search_contacts'],
    status: 'active',
    guardrails: { requireApprovalForExternalActions: true }
  };
  const persisted = [];
  const client = {
    async query(sql, params = []) {
      persisted.push({ sql, params });
      if (/SELECT \* FROM ai_agents/.test(sql)) return { rows: [agent] };
      if (/INSERT INTO ai_runs/.test(sql)) return { rows: [{ id: 'run-1', status: 'running' }] };
      if (/UPDATE ai_runs/.test(sql)) return { rows: [{ id: 'run-1', status: params[3] }] };
      if (/INSERT INTO ai_usage_events/.test(sql)) return { rows: [{ id: 'usage-1' }] };
      return { rows: [] };
    },
    release() {}
  };
  const pool = { connect: async () => client };
  const { ctx, result } = context('POST', '/api/ai/v2/agents/agent-1/run', {
    messages: [{ role: 'user', content: 'Find Jane in my workspace.' }]
  });
  ctx.pgPool = pool;
  let runtimeInput = null;
  ctx.runtime = {
    async runAgent(input) {
      runtimeInput = input;
      return {
        ok: true,
        runId: input.runId,
        status: 'completed',
        content: 'Found Jane Doe.',
        stepsCount: 2,
        toolCalls: [],
        citations: [],
        usage: {
          provider: 'local_embedded',
          model: 'operza-deterministic-v1',
          inputTokens: 12,
          outputTokens: 5,
          estimatedCostMicrocents: 0,
          actualProviderCostMicrocents: null
        },
        durationMs: 25
      };
    }
  };

  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  assert.equal(result.body.result.content, 'Found Jane Doe.');
  assert.equal(result.body.run.status, 'completed');
  assert.equal(runtimeInput.agentConfig.provider, 'local_embedded');
  assert.deepEqual(runtimeInput.agentConfig.allowedTools, ['crm.search_contacts']);
  assert.ok(persisted.some((entry) => /UPDATE ai_runs/.test(entry.sql)));
  assert.ok(persisted.some((entry) => /INSERT INTO ai_usage_events/.test(entry.sql)));
});

test('AI v2 agent execution blocks requests without a user message', async () => {
  const { ctx, result } = context('POST', '/api/ai/v2/agents/agent-1/run', { messages: [] });
  ctx.pgPool = { connect: async () => ({ query: async () => ({ rows: [] }), release() {} }) };
  ctx.runtime = { runAgent: async () => { throw new Error('must not run'); } };
  const originalPermission = ctx.actor.permissions;
  ctx.actor.permissions = ['ai:read'];
  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'INVALID_AGENT_INPUT');
  ctx.actor.permissions = originalPermission;
});

test('AI v2 returns tenant-scoped run details with plan, tool trace, and usage records', async () => {
  const run = { id: 'run-1', status: 'completed', agent_id: 'agent-1', provider: 'local_embedded', model: 'operza-deterministic-v1' };
  const plan = { id: 'plan-1', run_id: 'run-1', objective: 'Find a contact', steps_json: [{ action: 'search' }] };
  const toolCall = { id: 'tool-1', tool_name: 'crm.search_contacts', risk_level: 'read_only', status: 'executed', output_summary: { count: 1 } };
  const usage = { id: 'usage-1', request_type: 'chat', input_tokens: 12, output_tokens: 6, estimated_cost_microcents: 0 };
  const client = {
    async query(sql) {
      if (sql.includes('FROM ai_runs')) return { rows: [run] };
      if (sql.includes('FROM ai_agent_plans')) return { rows: [plan] };
      if (sql.includes('FROM ai_tool_calls')) return { rows: [toolCall] };
      if (sql.includes('FROM ai_usage_events')) return { rows: [usage] };
      return { rows: [] };
    },
    release() {}
  };
  const { ctx, result } = context('GET', '/api/ai/v2/runs/run-1');
  ctx.pgPool = { connect: async () => client };

  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  assert.equal(result.body.run.id, 'run-1');
  assert.equal(result.body.plan.objective, 'Find a contact');
  assert.equal(result.body.toolCalls[0].tool_name, 'crm.search_contacts');
  assert.equal(result.body.usage[0].input_tokens, 12);
});
