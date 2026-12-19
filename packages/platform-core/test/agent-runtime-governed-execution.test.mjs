import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoundedAgentRuntime } from '../src/ai/agent-runtime.mjs';

function createCostGovernance() {
  const recorded = [];
  return {
    recorded,
    checkPreflight: () => ({ allowed: true }),
    recordUsage: (event) => { recorded.push(event); return event; }
  };
}

test('bounded agent runtime exposes only allowlisted tool schemas to the model and records the actual tool result', async () => {
  const prompts = [];
  const executed = [];
  const providerGateway = {
    async complete(request) {
      prompts.push(request);
      if (prompts.length === 1) {
        return {
          content: '',
          toolCalls: [{ name: 'crm.search_contacts', arguments: { query: 'Jane' }, idempotencyKey: 'run-1:1:crm.search_contacts' }],
          usage: { inputTokens: 10, outputTokens: 3, estimatedCostMicrocents: 7 }
        };
      }
      return {
        content: 'I found one matching contact.',
        toolCalls: [],
        usage: { inputTokens: 15, outputTokens: 8, estimatedCostMicrocents: 9 }
      };
    }
  };
  const toolRegistry = {
    listTools: () => [
      { id: 'crm.search_contacts', name: 'Search contacts', description: 'Search tenant contacts', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
      { id: 'finance.issue_refund', name: 'Issue refund', description: 'Financial action', inputSchema: { type: 'object', properties: {} } }
    ],
    async authorizeAndExecute(args) {
      executed.push(args);
      return { ok: true, status: 'executed', toolId: args.toolId, result: { results: [{ id: 'contact-1' }] } };
    }
  };
  const costGovernance = createCostGovernance();
  const runtime = createBoundedAgentRuntime({ providerGateway, toolRegistry, costGovernance });

  const result = await runtime.runAgent({
    runId: 'run-1',
    agentConfig: {
      id: 'agent-1',
      providerId: 'test-provider',
      model: 'test-model',
      allowedTools: ['crm.search_contacts'],
      maxSteps: 4,
      maxToolCalls: 2,
      maxTokensPerRun: 512
    },
    messages: [{ role: 'user', content: 'Find Jane in my workspace.' }],
    actor: { user: { id: 'user-1' }, membership: { role: 'member' } },
    tenantContext: { agencyId: 'agency-1', locationId: 'location-1' }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'completed');
  assert.equal(result.content, 'I found one matching contact.');
  assert.equal(prompts.length, 2);
  assert.deepEqual(prompts[0].tools.map(tool => tool.function.name), ['crm.search_contacts']);
  const assistantToolRequest = prompts[1].messages.find(message => message.role === 'assistant' && Array.isArray(message.tool_calls));
  const toolResultMessage = prompts[1].messages.find(message => message.role === 'tool');
  assert.equal(assistantToolRequest.tool_calls[0].function.name, 'crm.search_contacts');
  assert.equal(toolResultMessage.tool_call_id, assistantToolRequest.tool_calls[0].id);
  assert.match(toolResultMessage.content, /status="executed"/);
  assert.deepEqual(executed[0].tenantContext, { agencyId: 'agency-1', locationId: 'location-1' });
  assert.equal(result.toolCalls[0].status, 'executed');
  assert.equal(costGovernance.recorded.length, 1);
});

test('bounded agent runtime never exposes tools when the agent has no explicit allowlist', async () => {
  let observedTools = null;
  const runtime = createBoundedAgentRuntime({
    providerGateway: {
      async complete(request) {
        observedTools = request.tools;
        return { content: 'No tools are available.', toolCalls: [], usage: {} };
      }
    },
    toolRegistry: {
      listTools: () => [{ id: 'crm.search_contacts', name: 'Search contacts', inputSchema: { type: 'object', properties: {} } }],
      authorizeAndExecute: async () => ({ status: 'executed' })
    },
    costGovernance: createCostGovernance()
  });

  const result = await runtime.runAgent({
    agentConfig: { providerId: 'test-provider', model: 'test-model' },
    messages: [{ role: 'user', content: 'Find a contact.' }],
    actor: { user: { id: 'user-1' }, membership: { role: 'viewer' } },
    tenantContext: { agencyId: 'agency-1', locationId: 'location-1' }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(observedTools, []);
});

test('bounded agent runtime accepts persisted provider fields and parses JSON-encoded tool arguments', async () => {
  const executions = [];
  let call = 0;
  const runtime = createBoundedAgentRuntime({
    providerGateway: {
      async complete(request) {
        call += 1;
        if (call === 1) {
          assert.equal(request.providerId, 'test-provider');
          return { toolCalls: [{ name: 'crm.search_contacts', arguments: '{"query":"Alice"}' }], usage: {} };
        }
        return { content: 'Done.', toolCalls: [], usage: {} };
      }
    },
    toolRegistry: {
      listTools: () => [{ id: 'crm.search_contacts', description: 'Search', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }],
      authorizeAndExecute: async (input) => { executions.push(input); return { status: 'executed' }; }
    },
    costGovernance: createCostGovernance()
  });

  const result = await runtime.runAgent({
    agentConfig: { provider: 'test-provider', model: 'model-1', allowedTools: ['crm.search_contacts'] },
    messages: [{ role: 'user', content: 'Search Alice.' }],
    actor: { id: 'user-1', role: 'viewer' },
    tenantContext: { agencyId: 'agency-1', locationId: 'location-1' }
  });

  assert.equal(result.content, 'Done.');
  assert.deepEqual(executions[0].args, { query: 'Alice' });
});


test('bounded agent runtime stops on approval proposals and never asks the model to continue as if the action ran', async () => {
  let modelCalls = 0;
  const costGovernance = createCostGovernance();
  const runtime = createBoundedAgentRuntime({
    providerGateway: {
      async complete() {
        modelCalls += 1;
        return {
          content: '',
          toolCalls: [{ name: 'finance.issue_refund', arguments: { invoiceId: 'inv-1', amountCents: 1000 } }],
          usage: { inputTokens: 5, outputTokens: 2 }
        };
      }
    },
    toolRegistry: {
      listTools: () => [{
        id: 'finance.issue_refund',
        name: 'Issue refund',
        riskClass: 'financial_operation',
        inputSchema: { type: 'object', properties: { invoiceId: { type: 'string' }, amountCents: { type: 'number' } } }
      }],
      authorizeAndExecute: async () => ({
        ok: false,
        status: 'proposal_required',
        code: 'HUMAN_APPROVAL_REQUIRED',
        riskClass: 'financial_operation'
      })
    },
    costGovernance
  });

  const result = await runtime.runAgent({
    runId: 'run-approval',
    agentConfig: { provider: 'test-provider', model: 'test-model', allowedTools: ['finance.issue_refund'] },
    messages: [{ role: 'user', content: 'Issue the refund.' }],
    actor: { id: 'user-1', role: 'admin' },
    tenantContext: { agencyId: 'agency-1', locationId: 'location-1' }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'awaiting_approval');
  assert.equal(result.toolCalls[0].status, 'proposal_required');
  assert.match(result.content, /requires human approval/i);
  assert.equal(modelCalls, 1);
  assert.equal(costGovernance.recorded.length, 1);
});

test('bounded runtime only forwards approval evidence for the exact same canonical tool arguments', async () => {
  const { createHash } = await import('node:crypto');
  const args = { amountCents: 1000, invoiceId: 'inv-1' };
  const stable = '{"amountCents":1000,"invoiceId":"inv-1"}';
  const inputDigest = createHash('sha256').update(stable).digest('hex');
  const observed = [];
  let providerCalls = 0;
  const runtime = createBoundedAgentRuntime({
    providerGateway: {
      async complete() {
        providerCalls += 1;
        if (providerCalls === 1 || providerCalls === 3) {
          return { content: '', toolCalls: [{ name: 'finance.issue_refund', arguments: args }], usage: {} };
        }
        return { content: 'Done.', toolCalls: [], usage: {} };
      }
    },
    toolRegistry: {
      listTools: () => [{ id: 'finance.issue_refund', name: 'Refund', riskClass: 'financial_operation', inputSchema: { type: 'object', properties: { amountCents: { type: 'number' }, invoiceId: { type: 'string' } } } }],
      async authorizeAndExecute(input) {
        observed.push(input.approvalEvidence);
        return input.approvalEvidence
          ? { status: 'executed', ok: true }
          : { status: 'proposal_required', ok: false, code: 'HUMAN_APPROVAL_REQUIRED' };
      }
    },
    costGovernance: createCostGovernance()
  });

  const approved = await runtime.runAgent({
    agentConfig: { provider: 'test', model: 'test', allowedTools: ['finance.issue_refund'] },
    messages: [{ role: 'user', content: 'Issue this refund.' }],
    actor: { id: 'approver-1', role: 'admin' },
    tenantContext: { agencyId: 'agency-1', locationId: 'location-1' },
    approvalEvidenceByTool: {
      'finance.issue_refund': [{
        toolId: 'finance.issue_refund',
        inputDigest,
        status: 'approved',
        approvedByActorId: 'approver-1'
      }]
    }
  });
  assert.equal(approved.toolCalls[0].status, 'executed');
  assert.equal(approved.status, 'completed');
  assert.equal(observed[0].inputDigest, inputDigest);

  const mismatch = await runtime.runAgent({
    agentConfig: { provider: 'test', model: 'test', allowedTools: ['finance.issue_refund'] },
    messages: [{ role: 'user', content: 'Issue a different refund.' }],
    actor: { id: 'approver-1', role: 'admin' },
    tenantContext: { agencyId: 'agency-1', locationId: 'location-1' },
    approvalEvidenceByTool: {
      'finance.issue_refund': [{
        toolId: 'finance.issue_refund',
        inputDigest: '0'.repeat(64),
        status: 'approved',
        approvedByActorId: 'approver-1'
      }]
    }
  });
  assert.equal(mismatch.status, 'awaiting_approval');
  assert.equal(observed[1], null);
});
