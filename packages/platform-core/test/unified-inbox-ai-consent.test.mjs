import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAiSupportSuggestion } from '../src/unified-inbox-2-0.mjs';

const messages = [
  { direction: 'in', senderType: 'customer', body: 'My order is delayed. Please help.', createdAt: '2026-12-17T10:00:00.000Z' }
];

test('Conversation AI does not call a provider until workspace processing consent is confirmed', async () => {
  let providerCalls = 0;
  const result = await buildAiSupportSuggestion({
    messages,
    modelRouter: { selectModel: () => ({ id: 'gpt-4o-mini' }) },
    aiAdapter: async () => { providerCalls += 1; return { draftReply: 'We can help.' }; },
    aiConfig: { enabled: true, hasCredentials: true, consentGranted: false }
  });
  assert.equal(result.aiAvailable, false);
  assert.equal(result.code, 'AI_PROCESSING_CONSENT_REQUIRED');
  assert.equal(result.draftReply, null);
  assert.equal(result.autoSend, false);
  assert.equal(providerCalls, 0);
});

test('Conversation AI returns a review-only draft after explicit processing consent', async () => {
  let receivedContext = null;
  const result = await buildAiSupportSuggestion({
    messages: [
      ...messages,
      { direction: 'in', senderType: 'customer', body: 'My card is 4111111111111111', createdAt: '2026-12-17T10:01:00.000Z' }
    ],
    contact: { firstName: 'Jane', lastName: 'Doe', company: 'Example Co', status: 'customer', email: 'jane@example.com' },
    modelRouter: { selectModel: () => ({ id: 'gpt-4o-mini' }) },
    aiAdapter: async ({ context }) => {
      receivedContext = context;
      return {
        draftReply: 'I am sorry your order is delayed. I will check its status.',
        summary: 'Customer reports a delayed order.',
        intent: 'order_status',
        sentiment: 'negative',
        nextSteps: ['Check order status']
      };
    },
    aiConfig: { enabled: true, hasCredentials: true, consentGranted: true }
  });
  assert.equal(result.aiAvailable, true);
  assert.equal(result.modelId, 'gpt-4o-mini');
  assert.equal(result.autoSend, false);
  assert.equal(result.requiresHumanApproval, true);
  assert.match(result.draftReply, /check its status/);
  assert.equal(receivedContext.contact.email, undefined);
  assert.ok(!JSON.stringify(receivedContext).includes('4111111111111111'));
});
