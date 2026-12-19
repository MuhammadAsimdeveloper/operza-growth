import test from 'node:test';
import assert from 'node:assert/strict';
import { executeStep } from '../src/engine.mjs';

const execution = {
  id: 'exec_ssrf_123',
  agencyId: 'agency_test_123',
  workflowId: 'wf_test_123',
  actorId: 'actor_test_123',
  allowDirectNetwork: true,
  mode: 'live'
};

test('direct URL workflow nodes remain disabled even when legacy allowDirectNetwork is true', async () => {
  const nodes = [
    { id: 'direct-webhook', type: 'webhook', config: { url: 'https://example.net/receive' } },
    { id: 'direct-http', type: 'http_request', config: { url: 'https://example.net/private' } },
    { id: 'direct-slack', type: 'slack_notify', config: { webhookUrl: 'https://hooks.slack.com/services/example' } }
  ];

  for (const node of nodes) {
    const result = await executeStep({
      node,
      execution: { ...execution },
      triggerContext: {}
    });
    assert.equal(result.status, 'failed');
    assert.equal(result.errorCode, 'DIRECT_NETWORK_TARGET_DISABLED');
  }
});

test('direct URL workflow nodes fail before validating or making any request', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    throw new Error('A direct network request must never be attempted');
  };

  try {
    const result = await executeStep({
      node: {
        id: 'direct-http-public',
        type: 'http_request',
        config: { url: 'https://example.net/health', method: 'GET' }
      },
      execution: { ...execution, allowDirectNetwork: true },
      triggerContext: {}
    });

    assert.equal(result.status, 'failed');
    assert.equal(result.errorCode, 'DIRECT_NETWORK_TARGET_DISABLED');
    assert.equal(fetchCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
