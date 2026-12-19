import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAiAgentPayload, DEFAULT_AGENT_TOOLS, parseAllowedTools, formatMicrocentsUsd } from '../src/lib/ai-studio-utils.mjs';

const models = [
  { provider: 'local_embedded', modelId: 'operza-deterministic-v1', readiness: 'operationally_verified', paid: false },
  { provider: 'gemini', modelId: 'gemini-1.5-flash', readiness: 'unavailable', paid: true },
];

test('new AI agents default to the bounded local model and read-only tool access', () => {
  const payload = buildAiAgentPayload({
    name: '  CRM assistant  ',
    modelId: 'operza-deterministic-v1',
    models,
  });
  assert.equal(payload.name, 'CRM assistant');
  assert.equal(payload.provider, 'local_embedded');
  assert.equal(payload.model, 'operza-deterministic-v1');
  assert.deepEqual(payload.allowedTools, DEFAULT_AGENT_TOOLS);
  assert.equal(payload.guardrails.requireApprovalForExternalActions, true);
});

test('agent configuration rejects unavailable models and blank names', () => {
  assert.throws(() => buildAiAgentPayload({ name: 'Agent', modelId: 'gemini-1.5-flash', models }), /not available/i);
  assert.throws(() => buildAiAgentPayload({ name: '  ', modelId: 'operza-deterministic-v1', models }), /name/i);
});

test('agent configuration bounds execution and removes unapproved tool IDs', () => {
  const payload = buildAiAgentPayload({
    name: 'Finance agent',
    modelId: 'operza-deterministic-v1',
    models,
    maxSteps: 100,
    maxTokensPerRun: 10,
    allowedTools: ['finance.issue_refund', 'not-a-real-tool', 'crm.search_contacts'],
  });
  assert.equal(payload.maxSteps, 25);
  assert.equal(payload.maxTokensPerRun, 128);
  assert.deepEqual(payload.allowedTools, ['finance.issue_refund', 'crm.search_contacts']);
});

test('stored tool lists accept arrays and JSON strings without exposing malformed data', () => {
  assert.deepEqual(parseAllowedTools('["crm.search_contacts"]'), ['crm.search_contacts']);
  assert.deepEqual(parseAllowedTools(['crm.search_contacts']), ['crm.search_contacts']);
  assert.deepEqual(parseAllowedTools('{bad json'), []);
});

test('AI run cost displays microcents as precise USD', () => {
  assert.equal(formatMicrocentsUsd(100_000_000), '$1.00000000');
  assert.equal(formatMicrocentsUsd(null), '$0.00000000');
});


test('AI Studio is available as a dedicated protected workspace route and navigation item', async () => {
  const { readFile } = await import('node:fs/promises');
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const shell = await readFile(new URL('../src/components/AppShell.tsx', import.meta.url), 'utf8');
  const page = await readFile(new URL('../src/pages/AiStudio.tsx', import.meta.url), 'utf8');
  assert.match(app, /path="ai-studio" element={<AiStudio \/>}/);
  assert.match(shell, /to: '\/ai-studio', label: 'AI Agent Studio'/);
  assert.match(page, /<AiStudio2Panel \/>/);
});
