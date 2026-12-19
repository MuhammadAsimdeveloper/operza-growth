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
      aiProviderGateway: {
        listModels: () => [{
          id: 'operza-deterministic-v1',
          modelId: 'operza-deterministic-v1',
          provider: 'local_embedded',
          available: true,
          providerStatus: 'sandbox_verified',
          capabilities: { textGeneration: true, structuredOutput: true, toolCalling: true, audioInput: false, audioOutput: false }
        }]
      },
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

test('AI v2 agent export strips tenant-owned references and credentials', async () => {
  const agent = {
    id: 'agent-source-id',
    agency_id: 'agency-foreign',
    location_id: 'location-foreign',
    name: 'Support',
    persona: 'support',
    system_prompt: 'Be safe.',
    provider: 'local_embedded',
    model: 'operza-deterministic-v1',
    max_steps: 5,
    max_tokens_per_run: 1024,
    allowed_tools: ['crm.search_contacts'],
    knowledge_base_ids: ['foreign-kb-id'],
    guardrails: { requireApprovalForExternalActions: true, apiKey: 'secret' },
    status: 'active',
    api_key: 'must-not-export'
  };
  const client = {
    async query(sql) {
      if (sql.includes('SELECT * FROM ai_agents')) return { rows: [agent] };
      return { rows: [] };
    },
    release() {}
  };
  const { ctx, result } = context('GET', '/api/ai/v2/agents/agent-1/export');
  ctx.pgPool = { connect: async () => client };

  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  assert.equal(result.body.bundle.agent.name, 'Support');
  assert.deepEqual(result.body.bundle.agent.knowledgeBaseIds, []);
  const serialized = JSON.stringify(result.body.bundle);
  assert.equal(serialized.includes('agency-foreign'), false);
  assert.equal(serialized.includes('foreign-kb-id'), false);
  assert.equal(serialized.includes('must-not-export'), false);
  assert.equal(serialized.includes('secret'), false);
});

test('AI v2 agent import validates and creates an inactive draft in the current tenant', async () => {
  const savedAgent = {
    id: 'agent-destination-id',
    name: 'Imported support',
    persona: 'support',
    provider: 'local_embedded',
    model: 'operza-deterministic-v1',
    status: 'draft',
    version: 1
  };
  const statements = [];
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('INSERT INTO ai_agents')) return { rows: [savedAgent] };
      return { rows: [] };
    },
    release() {}
  };
  const { ctx, result } = context('POST', '/api/ai/v2/agents/import', {
    bundle: {
      format: 'operza.ai-agent',
      formatVersion: 1,
      agent: {
        name: 'Imported support',
        persona: 'support',
        systemPrompt: 'Use workspace records.',
        provider: 'local_embedded',
        model: 'operza-deterministic-v1',
        maxSteps: 5,
        maxTokensPerRun: 1024,
        allowedTools: ['crm.search_contacts'],
        knowledgeBaseIds: ['source-tenant-kb'],
        guardrails: { requireApprovalForExternalActions: true }
      }
    }
  });
  ctx.pgPool = { connect: async () => client };
  ctx.modelRouter = {
    listModels: () => [{
      provider: 'local_embedded',
      modelId: 'operza-deterministic-v1',
      readiness: 'operationally_verified'
    }]
  };
  ctx.toolRegistry = { listTools: () => [{ id: 'crm.search_contacts' }] };

  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 201);
  assert.equal(result.body.importedAs, 'draft');
  assert.equal(result.body.agent.status, 'draft');
  assert.ok(statements.some((entry) => entry.sql.includes('INSERT INTO ai_agent_versions')));
  const insert = statements.find((entry) => entry.sql.includes('INSERT INTO ai_agents'));
  assert.equal(insert.params[1], 'agency-1');
  assert.equal(insert.params[2], 'location-1');
  assert.deepEqual(JSON.parse(insert.params[11]), []);
});

test('AI v2 agent export and import require explicit management permissions', async () => {
  const { ctx, result } = context('POST', '/api/ai/v2/agents/import', {});
  ctx.actor.permissions = ['ai:read'];
  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'FORBIDDEN');
});

test('AI tool approval is recorded as one-time evidence and does not execute the action immediately', async () => {
  const toolCallId = '33333333-3333-4333-8333-333333333333';
  const statements = [];
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('UPDATE ai_tool_calls') && sql.includes("approval_status = 'approved'")) {
        return { rows: [{
          id: toolCallId,
          run_id: 'run-1',
          tool_name: 'finance.issue_refund',
          risk_level: 'financial_operation',
          input_digest: 'a'.repeat(64),
          approval_status: 'approved',
          approved_by: 'user-1',
          approved_at: '2026-12-17T00:00:00.000Z',
          approval_expires_at: '2026-12-17T00:15:00.000Z'
        }] };
      }
      return { rows: [] };
    },
    release() {}
  };
  const { ctx, result } = context(
    'POST',
    '/api/ai/v2/tool-calls/' + toolCallId + '/approve',
    { note: 'Approved for the requested invoice only.' }
  );
  ctx.pgPool = { connect: async () => client };

  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  assert.equal(result.body.approval.status, 'approved');
  assert.equal(result.body.execution, 'not_started');
  assert.match(result.body.message, /exact same tool arguments/i);
  const update = statements.find((entry) => entry.sql.includes('UPDATE ai_tool_calls'));
  assert.deepEqual(update.params.slice(0, 4), ['agency-1', 'location-1', toolCallId, 'user-1']);
});

test('AI tool approval requires durable storage and approval permissions', async () => {
  const id = '33333333-3333-4333-8333-333333333333';
  const unavailable = context('POST', '/api/ai/v2/tool-calls/' + id + '/approve');
  assert.equal(await handleAi2Routes({}, {}, unavailable.ctx), true);
  assert.equal(unavailable.result.status, 503);

  const denied = context('POST', '/api/ai/v2/tool-calls/' + id + '/approve');
  denied.ctx.actor.permissions = ['ai:read'];
  denied.ctx.pgPool = { connect: async () => ({ query: async () => ({ rows: [] }), release() {} }) };
  assert.equal(await handleAi2Routes({}, {}, denied.ctx), true);
  assert.equal(denied.result.status, 403);
});

test('Voice Agent API exposes workspace-scoped drafts and honest channel readiness', async () => {
  const voiceAgent = {
    id: 'voice-agent-1',
    name: 'Website assistant',
    provider: 'openai',
    model: 'gpt-4o-mini',
    channel: 'web',
    status: 'draft',
    version: 1
  };
  const client = {
    async query(sql) {
      if (sql.includes('FROM ai_voice_agents')) return { rows: [voiceAgent] };
      return { rows: [] };
    },
    release() {}
  };
  const { ctx, result } = context('GET', '/api/ai/v2/voice-agents');
  ctx.pgPool = { connect: async () => client };
  ctx.aiProviderGateway = {
    listModels: () => [{
      id: 'gpt-4o-mini',
      provider: 'openai',
      available: false,
      providerStatus: 'not_configured',
      capabilities: { textGeneration: true, audioInput: true, audioOutput: true }
    }]
  };

  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  assert.equal(result.body.voiceAgents[0].id, 'voice-agent-1');
  assert.equal(result.body.channels.phone, false);
  assert.equal(result.body.channels.web, false);
  assert.equal(result.body.audioModels[0].id, 'gpt-4o-mini');
});

test('Voice Agent create persists only draft configurations in the active tenant', async () => {
  const statements = [];
  const saved = { id: 'voice-agent-1', name: 'Web assistant', status: 'draft', version: 1 };
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('INSERT INTO ai_voice_agents')) return { rows: [saved] };
      return { rows: [] };
    },
    release() {}
  };
  const { ctx, result } = context('POST', '/api/ai/v2/voice-agents', {
    name: 'Web assistant',
    description: 'Website support.',
    systemPrompt: 'Answer approved questions and transfer complex issues.',
    provider: 'openai',
    model: 'gpt-4o-mini',
    voiceId: 'alloy',
    language: 'en',
    channel: 'web',
    status: 'active',
    allowedTools: [],
    enabledFeatures: { transcription: true, recording: false, summaries: true },
    handoffPolicy: { enabled: true, target: 'human_queue' }
  });
  ctx.pgPool = { connect: async () => client };
  ctx.aiProviderGateway = {
    listModels: () => [{
      id: 'gpt-4o-mini',
      provider: 'openai',
      available: true,
      providerStatus: 'production_connected',
      capabilities: { textGeneration: true, audioInput: true, audioOutput: true }
    }]
  };
  ctx.toolRegistry = { listTools: () => [] };

  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 201);
  assert.equal(result.body.voiceAgent.status, 'draft');
  const insert = statements.find((entry) => entry.sql.includes('INSERT INTO ai_voice_agents'));
  assert.equal(insert.params[1], 'agency-1');
  assert.equal(insert.params[2], 'location-1');
  assert.equal(insert.params[10], 'web');
});

test('Voice Agent activation is blocked without a verified live channel transport', async () => {
  const id = '33333333-3333-4333-8333-333333333333';
  const statements = [];
  const voiceAgent = {
    id,
    name: 'Web assistant',
    description: 'Website support.',
    system_prompt: 'Answer safely.',
    provider: 'openai',
    model: 'gpt-4o-mini',
    voice_id: 'alloy',
    language: 'en',
    channel: 'web',
    status: 'draft',
    enabled_features: { transcription: true, recording: false, summaries: true },
    handoff_policy: { enabled: true, target: 'human_queue' },
    allowed_tools: []
  };
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('FROM ai_voice_agents')) return { rows: [voiceAgent] };
      return { rows: [] };
    },
    release() {}
  };
  const { ctx, result } = context('POST', '/api/ai/v2/voice-agents/' + id + '/activate');
  ctx.pgPool = { connect: async () => client };
  ctx.aiProviderGateway = {
    listModels: () => [{
      id: 'gpt-4o-mini',
      provider: 'openai',
      available: true,
      providerStatus: 'production_connected',
      capabilities: { textGeneration: true, audioInput: true, audioOutput: true }
    }]
  };
  ctx.toolRegistry = { listTools: () => [] };

  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 409);
  assert.equal(result.body.code, 'VOICE_CHANNEL_NOT_CONNECTED');
  assert.equal(statements.some((entry) => entry.sql.includes('UPDATE ai_voice_agents SET status=\'active\'')), false);
});
