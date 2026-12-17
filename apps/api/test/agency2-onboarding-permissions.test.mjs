import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAgency2Routes } from '../routes/agency2.mjs';

function makeContext({ actor, body = {} }) {
  const result = { status: null, body: null };
  const ctx = {
    method: 'PATCH',
    pathname: '/api/agency/v2/onboarding',
    actor,
    agency: {
      id: 'agency-1',
      name: 'Example Agency',
      email: 'owner@example.com',
      defaultTimezone: 'Asia/Karachi',
      defaultCurrency: 'PKR',
      onboardingState: {}
    },
    activeLocation: { id: 'location-1' },
    state: {
      locations: [{ id: 'location-1', agencyId: 'agency-1', status: 'active' }],
      records: { team: [{ id: 'owner-1', agencyId: 'agency-1', status: 'active' }] }
    },
    pgPool: null,
    readBody: async () => body,
    saveState: async () => {},
    auditLog() {},
    sendJson(_res, status, payload) {
      result.status = status;
      result.body = payload;
    }
  };
  return { ctx, result };
}

test('agency onboarding updates require workspace settings authority', async () => {
  const { ctx, result } = makeContext({
    actor: {
      user: { id: 'member-1', role: 'member' },
      membership: { role: 'member', status: 'active' },
      permissions: ['contacts:read']
    },
    body: { completedSteps: ['security_review'] }
  });
  assert.equal(await handleAgency2Routes({}, {}, ctx), true);
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'FORBIDDEN');
});

test('agency onboarding accepts known steps and persists manual security review', async () => {
  const { ctx, result } = makeContext({
    actor: {
      user: { id: 'owner-1', role: 'owner' },
      membership: { role: 'owner', status: 'active' },
      permissions: ['*']
    },
    body: { completedSteps: ['security_review'], dismissed: false }
  });
  assert.equal(await handleAgency2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  const securityStep = result.body.onboarding.steps.find((step) => step.id === 'security_review');
  assert.equal(securityStep.completed, true);
  assert.equal(result.body.onboarding.dismissed, false);
  assert.deepEqual(ctx.agency.onboardingState.completedSteps, ['security_review']);
});

test('agency onboarding rejects unknown checklist step identifiers', async () => {
  const { ctx, result } = makeContext({
    actor: {
      user: { id: 'owner-1', role: 'owner' },
      membership: { role: 'owner', status: 'active' },
      permissions: ['*']
    },
    body: { completedSteps: ['security_review', 'delete_all_data'] }
  });
  assert.equal(await handleAgency2Routes({}, {}, ctx), true);
  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'INVALID_ONBOARDING_STEPS');
});
