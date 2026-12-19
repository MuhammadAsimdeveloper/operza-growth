import test from 'node:test';
import assert from 'node:assert/strict';
import { executeStep } from '../src/engine.mjs';

test('email and SMS workflow nodes fail closed until a trusted provider is verified', async () => {
  const calls = [];
  for (const node of [
    { id: 'email-unconfigured', type: 'send_email', config: { to: 'client@example.net', subject: 'Hello', body: 'Test' } },
    { id: 'sms-unconfigured', type: 'send_sms', config: { phone: '+15550000000', message: 'Test' } }
  ]) {
    const providerKey = node.type === 'send_email' ? 'email' : 'sms';
    const result = await executeStep({
      node,
      execution: {
        mode: 'live',
        id: `exec-${node.id}`,
        agencyId: 'agency-1',
        workflowId: 'wf-external-1',
        actorId: 'owner-1',
        consent: true,
        providerStatuses: { [providerKey]: 'unconfigured' }
      },
      triggerContext: {},
      crmActions: {
        async sendEmail(payload) { calls.push({ type: 'email', payload }); },
        async sendSms(payload) { calls.push({ type: 'sms', payload }); }
      }
    });
    assert.equal(result.status, 'failed');
    assert.equal(result.errorCode, 'PROVIDER_UNVERIFIED');
  }
  assert.deepEqual(calls, [], 'Unverified email/SMS actions must never call CRM delivery adapters');
});

test('zapier node simulates in dry-run mode without external side effects', async () => {
  const node = {
    id: 'node-zap-1',
    type: 'zapier',
    config: {
      webhookUrl: 'https://hooks.zapier.com/hooks/catch/999/abc/',
      eventName: 'lead.qualified',
      payload: { leadTier: 'enterprise', budget: 100000 }
    }
  };

  const res = await executeStep({
    node,
    execution: { mode: 'dry_run', id: 'exec-dry-1', agencyId: 'agency-1' },
    triggerContext: { contact: { email: 'ceo@enterprise.test' } }
  });

  assert.equal(res.status, 'simulated');
  assert.equal(res.result.sideEffectsDisabled, true);
  assert.equal(res.result.mode, 'dry_run');
});

test('zapier node rejects invalid non-HTTPS Zapier hook in live mode', async () => {
  const res = await executeStep({
    node: {
      id: 'node-zap-2',
      type: 'zapier',
      config: { webhookUrl: 'http://malicious-site.test/exploit' }
    },
    execution: { mode: 'live', id: 'exec-live-1', agencyId: 'agency-1', workflowId: 'wf-1' },
    triggerContext: {}
  });

  assert.equal(res.status, 'failed');
  assert.equal(res.errorCode, 'INVALID_ZAPIER_URL');
});

test('zapier node fails closed when consent is missing in live mode', async () => {
  const res = await executeStep({
    node: {
      id: 'node-zap-consent',
      type: 'zapier',
      config: { webhookUrl: 'https://hooks.zapier.com/hooks/catch/123/xyz/', eventName: 'contact.created' }
    },
    execution: {
      mode: 'live',
      id: 'exec-live-no-consent',
      agencyId: 'agency-1',
      workflowId: 'wf-consent',
      providerStatuses: { zapier: 'verified' },
      consent: false
    },
    triggerContext: { contact: { email: 'sarah@skynet.test' } },
    providerExecutor: async () => {
      throw new Error('provider executor must not be reached without consent');
    }
  });

  assert.equal(res.status, 'failed');
  assert.equal(res.errorCode, 'CONSENT_REQUIRED');
});

test('zapier node fails closed when provider is unverified in live mode', async () => {
  const res = await executeStep({
    node: {
      id: 'node-zap-unverified',
      type: 'zapier',
      config: { webhookUrl: 'https://hooks.zapier.com/hooks/catch/123/xyz/', eventName: 'contact.created' }
    },
    execution: {
      mode: 'live',
      id: 'exec-live-unverified',
      agencyId: 'agency-1',
      workflowId: 'wf-unverified',
      consent: true,
      providerStatuses: { zapier: 'unconfigured' }
    },
    triggerContext: { contact: { email: 'sarah@skynet.test' } },
    providerExecutor: async () => {
      throw new Error('provider executor must not be reached with an unverified provider');
    }
  });

  assert.equal(res.status, 'failed');
  assert.equal(res.errorCode, 'PROVIDER_UNVERIFIED');
});

test('zapier node uses the trusted provider executor in live mode', async () => {
  let call;
  const res = await executeStep({
    node: {
      id: 'node-zap-3',
      type: 'zapier',
      config: {
        webhookUrl: 'https://hooks.zapier.com/hooks/catch/123/xyz/',
        eventName: 'contact.created',
        signingSecret: 'test-secret-key-123'
      }
    },
    execution: {
      mode: 'live',
      id: 'exec-live-3',
      agencyId: 'agency-1',
      workflowId: 'wf-3',
      consent: true,
      providerStatuses: { zapier: 'verified' }
    },
    triggerContext: { contact: { email: 'sarah@skynet.test' } },
    providerExecutor: async args => {
      call = args;
      return {
        dispatched: true,
        httpStatus: 200,
        zapierStatus: 'dispatched'
      };
    }
  });

  assert.equal(res.status, 'completed');
  assert.equal(res.result.zapierStatus, 'dispatched');
  assert.equal(call.invocation.providerKey, 'zapier');
  assert.ok(call.idempotencyKey);
  assert.equal(call.node.config.webhookUrl, 'https://hooks.zapier.com/hooks/catch/123/xyz/');
  assert.equal(call.context.contact.email, 'sarah@skynet.test');
  assert.equal(Object.hasOwn(call.invocation.input, 'signingSecret'), false);
});

test('zapier node fails closed when the trusted provider executor is unavailable', async () => {
  const res = await executeStep({
    node: {
      id: 'node-zap-no-executor',
      type: 'zapier',
      config: { webhookUrl: 'https://hooks.zapier.com/hooks/catch/123/xyz/' }
    },
    execution: {
      mode: 'live',
      id: 'exec-live-no-executor',
      agencyId: 'agency-1',
      workflowId: 'wf-no-executor',
      consent: true,
      providerStatuses: { zapier: 'verified' }
    },
    triggerContext: {}
  });

  assert.equal(res.status, 'failed');
  assert.equal(res.errorCode, 'PROVIDER_ADAPTER_UNAVAILABLE');
});

test('provider simulation is surfaced as simulated, never as a dispatched success', async () => {
  const res = await executeStep({
    node: {
      id: 'node-zap-simulation',
      type: 'zapier',
      config: { webhookUrl: 'https://hooks.zapier.com/hooks/catch/123/simulation' }
    },
    execution: {
      mode: 'live',
      id: 'exec-zap-simulation',
      agencyId: 'agency-1',
      workflowId: 'wf-simulation',
      consent: true,
      providerStatuses: { zapier: 'verified' }
    },
    triggerContext: {},
    providerExecutor: async () => ({
      simulated: true,
      httpStatus: 0,
      reason: 'TEST_ONLY_SIMULATION'
    })
  });

  assert.equal(res.status, 'simulated');
  assert.equal(res.result.dispatch, 'simulated');
  assert.equal(res.result.mode, 'simulation');
  assert.equal(res.result.sideEffectsDisabled, true);
  assert.equal(res.result.httpStatus, 0);
});

test('zapier provider dispatch errors fail the workflow step', async () => {
  const res = await executeStep({
    node: {
      id: 'node-zap-fail',
      type: 'zapier',
      config: { webhookUrl: 'https://hooks.zapier.com/hooks/catch/123/fail/', eventName: 'contact.created' }
    },
    execution: {
      mode: 'live',
      id: 'exec-live-fail',
      agencyId: 'agency-1',
      workflowId: 'wf-fail',
      consent: true,
      providerStatuses: { zapier: 'verified' }
    },
    triggerContext: { contact: { email: 'sarah@skynet.test' } },
    providerExecutor: async () => {
      throw Object.assign(new Error('Webhook provider rejected dispatch'), { code: 'ZAPIER_DISPATCH_REJECTED' });
    }
  });

  assert.equal(res.status, 'failed');
  assert.equal(res.errorCode, 'ZAPIER_DISPATCH_REJECTED');
});
