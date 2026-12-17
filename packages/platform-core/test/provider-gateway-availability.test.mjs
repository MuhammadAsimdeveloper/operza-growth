import test from 'node:test';
import assert from 'node:assert/strict';
import { createAiProviderGateway, PROVIDER_STATUSES } from '../src/ai/provider-gateway.mjs';

test('a configured provider without a completion adapter cannot expose executable models', () => {
  const gateway = createAiProviderGateway({
    providers: [{
      id: 'gemini',
      name: 'Google Gemini',
      configured: true,
      status: PROVIDER_STATUSES.CONFIGURED,
      capabilities: { textGeneration: true, toolCalling: true }
    }],
    models: [{
      id: 'gemini-test',
      provider: 'gemini',
      capabilities: { textGeneration: true, toolCalling: true },
      pricingMicrocentsPer1k: { input: 0, output: 0 }
    }]
  });

  const model = gateway.listModels()[0];
  assert.equal(model.providerStatus, PROVIDER_STATUSES.CONFIGURED);
  assert.equal(model.available, false);
  assert.equal(gateway.selectModel({ preferredModel: 'gemini-test' }), null);
});

test('a configured provider with a completion adapter exposes its compatible model', () => {
  const gateway = createAiProviderGateway({
    providers: [{
      id: 'local',
      name: 'Local',
      configured: true,
      status: PROVIDER_STATUSES.SANDBOX_VERIFIED,
      capabilities: { textGeneration: true, toolCalling: true },
      complete: async () => ({ content: 'ok', usage: {} })
    }],
    models: [{
      id: 'local-test',
      provider: 'local',
      capabilities: { textGeneration: true, toolCalling: true },
      pricingMicrocentsPer1k: { input: 0, output: 0 }
    }]
  });

  assert.equal(gateway.listModels()[0].available, true);
  assert.equal(gateway.selectModel({ preferredModel: 'local-test', requiresTools: true }).id, 'local-test');
});
