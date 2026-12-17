import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assertEmailRecipientsNotSuppressed } from '../src/trusted-handlers.mjs';

const tenant = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  locationId: '22222222-2222-4222-8222-222222222222'
};

function poolFor({ suppressedEmail = null, contactEmail = null } = {}) {
  const calls = [];
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes("SELECT body->>'email'")) {
        return { rows: contactEmail ? [{ email: contactEmail }] : [] };
      }
      if (sql.includes('FROM email_suppressions')) {
        const hash = createHash('sha256').update(String(suppressedEmail || '').toLowerCase()).digest('hex');
        return params[2] === hash && suppressedEmail
          ? { rows: [{ suppression_type: 'spam_report' }] }
          : { rows: [] };
      }
      return { rows: [] };
    },
    release() {}
  };
  return { calls, connect: async () => client };
}

test('workflow email suppression checks are tenant-scoped and allow non-suppressed recipients', async () => {
  const pool = poolFor();
  const result = await assertEmailRecipientsNotSuppressed({
    pool,
    ...tenant,
    recipients: 'person@example.com'
  });
  assert.equal(result.checked, 1);
  const lookup = pool.calls.find((call) => call.sql.includes('FROM email_suppressions'));
  assert.deepEqual(lookup.params.slice(0, 2), [tenant.tenantId, tenant.locationId]);
});

test('workflow email dispatch rejects a persisted complaint suppression', async () => {
  const pool = poolFor({ suppressedEmail: 'blocked@example.com' });
  await assert.rejects(
    assertEmailRecipientsNotSuppressed({
      pool,
      ...tenant,
      recipients: 'Blocked@Example.com'
    }),
    { code: 'EMAIL_RECIPIENT_SUPPRESSED' }
  );
});

test('workflow email suppression resolves tenant contact IDs before sending', async () => {
  const pool = poolFor({ suppressedEmail: 'blocked@example.com', contactEmail: 'blocked@example.com' });
  await assert.rejects(
    assertEmailRecipientsNotSuppressed({
      pool,
      ...tenant,
      recipients: '33333333-3333-4333-8333-333333333333'
    }),
    { code: 'EMAIL_RECIPIENT_SUPPRESSED' }
  );
  const contactLookup = pool.calls.find((call) => call.sql.includes("SELECT body->>'email'"));
  assert.deepEqual(contactLookup.params, [
    tenant.tenantId,
    tenant.locationId,
    ['33333333-3333-4333-8333-333333333333']
  ]);
});

test('workflow email sending fails closed when tenant suppression storage is unavailable', async () => {
  await assert.rejects(
    assertEmailRecipientsNotSuppressed({
      pool: null,
      ...tenant,
      recipients: 'person@example.com'
    }),
    { code: 'EMAIL_SUPPRESSION_STORAGE_UNAVAILABLE' }
  );
});
