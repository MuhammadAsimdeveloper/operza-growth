import test from 'node:test';
import assert from 'node:assert/strict';
import { exportAgentBundle, validateAgentImport } from '../src/ai/agent-transfer.mjs';

const models = [
  { provider: 'openai', modelId: 'gpt-4o-mini', readiness: 'configured' },
  { provider: 'local_embedded', modelId: 'operza-deterministic-v1', readiness: 'sandbox_verified' },
  { provider: 'anthropic', modelId: 'claude-3-5-haiku-latest', readiness: 'unavailable' }
];
const toolIds = ['crm.search_contacts'];

const portableBundle = {
  format: 'operza.ai-agent',
  formatVersion: 1,
  agent: {
    name: 'Support specialist',
    persona: 'support',
    systemPrompt: 'Answer using approved workspace records.',
    provider: 'openai',
    model: 'gpt-4o-mini',
    maxSteps: 5,
    maxTokensPerRun: 2048,
    allowedTools: ['crm.search_contacts'],
    knowledgeBaseIds: ['source-from-another-workspace'],
    guardrails: { requireApprovalForExternalActions: true }
  }
};

test('agent export contains portable configuration but no tenant, record IDs, or credentials', () => {
  const bundle = exportAgentBundle({
    id: 'agent-secret-id',
    agency_id: 'agency-secret-id',
    location_id: 'location-secret-id',
    name: 'Support specialist',
    persona: 'support',
    system_prompt: 'Be safe.',
    provider: 'openai',
    model: 'gpt-4o-mini',
    max_steps: 5,
    max_tokens_per_run: 2048,
    allowed_tools: ['crm.search_contacts'],
    knowledge_base_ids: ['tenant-private-source'],
    guardrails: { requireApprovalForExternalActions: true },
    api_key: 'must-not-export'
  });

  assert.equal(bundle.format, 'operza.ai-agent');
  assert.equal(bundle.formatVersion, 1);
  assert.equal(bundle.agent.name, 'Support specialist');
  assert.deepEqual(bundle.agent.knowledgeBaseIds, []);
  assert.equal(JSON.stringify(bundle).includes('agency-secret-id'), false);
  assert.equal(JSON.stringify(bundle).includes('must-not-export'), false);
  assert.equal(JSON.stringify(bundle).includes('tenant-private-source'), false);
});

test('agent import validates current provider, model and tools and resets tenant-bound references', () => {
  const result = validateAgentImport(portableBundle, { models, toolIds });
  assert.equal(result.valid, true);
  assert.equal(result.value.status, 'draft');
  assert.equal(result.value.provider, 'openai');
  assert.equal(result.value.model, 'gpt-4o-mini');
  assert.deepEqual(result.value.allowedTools, ['crm.search_contacts']);
  assert.deepEqual(result.value.knowledgeBaseIds, []);
  assert.equal('id' in result.value, false);
  assert.equal('agencyId' in result.value, false);
});

test('agent import rejects unknown tools and provider/model mismatches', () => {
  const unknownTool = validateAgentImport({
    ...portableBundle,
    agent: { ...portableBundle.agent, allowedTools: ['crm.delete_everything'] }
  }, { models, toolIds });
  assert.equal(unknownTool.valid, false);
  assert.ok(unknownTool.errors.some((error) => error.code === 'AI_AGENT_TOOL_UNAVAILABLE'));

  const mismatch = validateAgentImport({
    ...portableBundle,
    agent: { ...portableBundle.agent, provider: 'anthropic' }
  }, { models, toolIds });
  assert.equal(mismatch.valid, false);
  assert.ok(mismatch.errors.some((error) => error.code === 'AI_MODEL_PROVIDER_MISMATCH'));
});

test('agent import rejects unsupported formats, unavailable models and unsafe bounds', () => {
  const unsupported = validateAgentImport({ ...portableBundle, formatVersion: 99 }, { models, toolIds });
  assert.equal(unsupported.valid, false);
  assert.ok(unsupported.errors.some((error) => error.code === 'UNSUPPORTED_AGENT_BUNDLE'));

  const unavailable = validateAgentImport({
    ...portableBundle,
    agent: { ...portableBundle.agent, provider: 'anthropic', model: 'claude-3-5-haiku-latest' }
  }, { models, toolIds });
  assert.equal(unavailable.valid, false);
  assert.ok(unavailable.errors.some((error) => error.code === 'AI_MODEL_UNAVAILABLE'));

  const unsafe = validateAgentImport({
    ...portableBundle,
    agent: { ...portableBundle.agent, maxSteps: 999, maxTokensPerRun: 999999 }
  }, { models, toolIds });
  assert.equal(unsafe.valid, false);
  assert.ok(unsafe.errors.some((error) => error.code === 'INVALID_AGENT_LIMITS'));
});
