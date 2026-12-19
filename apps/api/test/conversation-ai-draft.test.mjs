import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSupport2Routes } from '../routes/support2.mjs';

function makeContext({ consent = false, providerConfigured = true } = {}) {
  const result = { status: null, body: null };
  let completionCalls = 0;
  const ctx = {
    method: 'POST',
    pathname: '/api/support/v2/conversations/conversation-1/ai-suggest',
    actor: {
      user: { id: 'agent-1', role: 'owner' },
      membership: { role: 'owner', status: 'active' },
      permissions: ['conversations:read', 'ai:read']
    },
    agency: { id: 'agency-1' },
    activeLocation: { id: 'location-1' },
    pgPool: null,
    state: { conversations: [], records: {} },
    readBody: async () => ({
      aiProcessingConsent: consent,
      messages: [{ direction: 'in', senderType: 'customer', body: 'Where is my order?' }]
    }),
    sendJson(_res, status, payload) {
      result.status = status;
      result.body = payload;
    },
    auditLog() {},
    aiProviderGateway: {
      selectModel: () => providerConfigured ? { id: 'gpt-4o-mini', provider: 'openai' } : null,
      async complete() {
        completionCalls += 1;
        return {
          content: JSON.stringify({
            draftReply: 'I can check the current status of your order.',
            summary: 'Customer asks for order status.',
            intent: 'order_status',
            sentiment: 'neutral',
            nextSteps: ['Check order record']
          })
        };
      }
    }
  };
  return { ctx, result, completionCalls: () => completionCalls };
}

test('Conversation AI suggestion requires explicit processing consent before model completion', async () => {
  const testContext = makeContext({ consent: false });
  assert.equal(await handleSupport2Routes({
    req: { url: testContext.ctx.pathname, headers: { host: 'localhost' } },
    res: {},
    pathname: testContext.ctx.pathname,
    method: 'POST',
    ctx: testContext.ctx
  }), true);
  assert.equal(testContext.result.status, 200);
  assert.equal(testContext.result.body.code, 'AI_PROCESSING_CONSENT_REQUIRED');
  assert.equal(testContext.completionCalls(), 0);
  assert.equal(testContext.result.body.autoSend, false);
});

test('Conversation AI calls the configured provider and returns a draft for human review', async () => {
  const testContext = makeContext({ consent: true });
  assert.equal(await handleSupport2Routes({
    req: { url: testContext.ctx.pathname, headers: { host: 'localhost' } },
    res: {},
    pathname: testContext.ctx.pathname,
    method: 'POST',
    ctx: testContext.ctx
  }), true);
  assert.equal(testContext.result.status, 200);
  assert.equal(testContext.result.body.aiAvailable, true);
  assert.equal(testContext.result.body.draftReply, 'I can check the current status of your order.');
  assert.equal(testContext.result.body.autoSend, false);
  assert.equal(testContext.result.body.requiresHumanApproval, true);
  assert.equal(testContext.completionCalls(), 1);
});
