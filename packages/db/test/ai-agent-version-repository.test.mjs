import test from 'node:test';
import assert from 'node:assert/strict';
import { createAi2Repository } from '../lib/ai-2-repository.mjs';

function fakeTx({ agent = null, updatedAgent = null, versions = [] } = {}) {
  const calls = [];
  return {
    agencyId: 'agency-1',
    locationId: 'location-1',
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('UPDATE ai_agents')) return { rows: updatedAgent ? [updatedAgent] : [] };
      if (sql.includes('SELECT id, version, configuration, created_by, created_at')) return { rows: versions };
      if (sql.includes('RETURNING *') && sql.includes('INSERT INTO ai_agents')) return { rows: [agent] };
      return { rows: [] };
    }
  };
}

test('creating an AI agent records its first immutable configuration version', async () => {
  const agent = {
    id: 'agent-1',
    name: 'Support',
    persona: 'support',
    system_prompt: 'Be helpful.',
    provider: 'local_embedded',
    model: 'operza-deterministic-v1',
    max_steps: 5,
    max_tokens_per_run: 1024,
    allowed_tools: ['crm.search_contacts'],
    knowledge_base_ids: [],
    guardrails: { requireApprovalForExternalActions: true },
    status: 'draft',
    version: 1
  };
  const tx = fakeTx({ agent });
  const repo = createAi2Repository();
  const created = await repo.createAgent(tx, {
    name: 'Support',
    persona: 'support',
    systemPrompt: 'Be helpful.',
    provider: 'local_embedded',
    model: 'operza-deterministic-v1',
    maxSteps: 5,
    maxTokensPerRun: 1024,
    allowedTools: ['crm.search_contacts'],
    knowledgeBaseIds: [],
    guardrails: { requireApprovalForExternalActions: true },
    status: 'draft',
    createdBy: 'user-1'
  });
  assert.equal(created.id, 'agent-1');
  const snapshot = tx.calls.find((call) => call.sql.includes('INSERT INTO ai_agent_versions'));
  assert.ok(snapshot);
  assert.deepEqual(JSON.parse(snapshot.params[4]), {
    name: 'Support',
    persona: 'support',
    systemPrompt: 'Be helpful.',
    provider: 'local_embedded',
    model: 'operza-deterministic-v1',
    maxSteps: 5,
    maxTokensPerRun: 1024,
    allowedTools: ['crm.search_contacts'],
    knowledgeBaseIds: [],
    guardrails: { requireApprovalForExternalActions: true },
    status: 'draft'
  });
});

test('agent updates use optimistic version checking and append the next snapshot', async () => {
  const updatedAgent = {
    id: 'agent-1', version: 2, name: 'Support v2',
    persona: 'support', system_prompt: 'Updated instructions.',
    provider: 'local_embedded', model: 'operza-deterministic-v1',
    max_steps: 6, max_tokens_per_run: 1024,
    allowed_tools: [], knowledge_base_ids: [],
    guardrails: { requireApprovalForExternalActions: true }, status: 'active'
  };
  const tx = fakeTx({ updatedAgent });
  const repo = createAi2Repository();
  const result = await repo.updateAgent(tx, {
    id: 'agent-1',
    expectedVersion: 1,
    name: 'Support v2',
    persona: 'support',
    systemPrompt: 'Updated instructions.',
    provider: 'local_embedded',
    model: 'operza-deterministic-v1',
    maxSteps: 6,
    maxTokensPerRun: 1024,
    allowedTools: [],
    knowledgeBaseIds: [],
    guardrails: { requireApprovalForExternalActions: true },
    status: 'active',
    updatedBy: 'user-1'
  });
  assert.equal(result.version, 2);
  const update = tx.calls.find((call) => call.sql.includes('UPDATE ai_agents'));
  assert.ok(update.sql.includes('version = version + 1'));
  assert.equal(update.params.at(-1), 1);
  assert.ok(tx.calls.some((call) => call.sql.includes('INSERT INTO ai_agent_versions') && call.params[3] === 2));
});

test('agent version history is read within the active tenant context', async () => {
  const tx = fakeTx({ versions: [{ id: 'version-1', version: 1, configuration: {} }] });
  const rows = await createAi2Repository().listAgentVersions(tx, { agentId: 'agent-1' });
  const query = tx.calls[0];
  assert.deepEqual(rows, [{ id: 'version-1', version: 1, configuration: {} }]);
  assert.match(query.sql, /agency_id = \$1 AND location_id = \$2 AND agent_id = \$3/);
  assert.deepEqual(query.params, ['agency-1', 'location-1', 'agent-1']);
});
