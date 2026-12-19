import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normaliseEmailDomain,
  normaliseDnsAuthRecords,
  verifyEmailAuthDnsRecords
} from '../src/communications/email-auth-dns.mjs';

test('email DNS records normalise root and relative hostnames to the configured domain', () => {
  assert.deepEqual(normaliseDnsAuthRecords('Example.COM', [
    { type: 'TXT', host: '@', value: 'v=spf1 include:sendgrid.net ~all' },
    { type: 'CNAME', host: 's1._domainkey', value: 's1.domainkey.example.net.' }
  ]), [
    { type: 'TXT', host: 'example.com', expectedValue: 'v=spf1 include:sendgrid.net ~all' },
    { type: 'CNAME', host: 's1._domainkey.example.com', expectedValue: 's1.domainkey.example.net.' }
  ]);
});

test('email DNS records reject invalid domains, duplicate hosts and unsupported types', () => {
  assert.throws(() => normaliseEmailDomain('not a domain'), { code: 'INVALID_EMAIL_DOMAIN' });
  assert.throws(() => normaliseDnsAuthRecords('example.com', [
    { type: 'A', host: '@', value: '127.0.0.1' }
  ]), { code: 'INVALID_EMAIL_DNS_RECORD_TYPE' });
  assert.throws(() => normaliseDnsAuthRecords('example.com', [
    { type: 'TXT', host: 's1', value: 'a' },
    { type: 'TXT', host: 's1', value: 'b' }
  ]), { code: 'DUPLICATE_EMAIL_DNS_RECORD' });
});

test('email DNS verification compares TXT segments and CNAME values with case/trailing-dot tolerance', async () => {
  const records = normaliseDnsAuthRecords('example.com', [
    { type: 'TXT', host: '@', value: 'v=spf1 include:sendgrid.net ~all' },
    { type: 'CNAME', host: 's1._domainkey', value: 's1.domainkey.example.net' }
  ]);
  const result = await verifyEmailAuthDnsRecords(records, {
    resolveTxt: async () => [['v=spf1 ', 'include:sendgrid.net ~all']],
    resolveCname: async () => ['S1.DOMAINKEY.EXAMPLE.NET.']
  });
  assert.equal(result.verified, true);
  assert.equal(result.observedRecords.length, 2);
});

test('email DNS verification reports unmatched and unavailable lookups without claiming success', async () => {
  const records = normaliseDnsAuthRecords('example.com', [
    { type: 'TXT', host: '@', value: 'v=spf1 include:sendgrid.net ~all' }
  ]);
  const failed = await verifyEmailAuthDnsRecords(records, {
    resolveTxt: async () => [['v=spf1 include:other.net ~all']],
    resolveCname: async () => []
  });
  assert.equal(failed.verified, false);
  assert.equal(failed.observedRecords[0].matched, false);

  const unavailable = await verifyEmailAuthDnsRecords(records, {});
  assert.equal(unavailable.unavailable, true);
  assert.equal(unavailable.verified, false);
});
