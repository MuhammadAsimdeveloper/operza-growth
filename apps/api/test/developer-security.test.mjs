import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  API_KEY_SCOPES,
  normalizeApiKeyScopes,
  hasApiKeyScope,
  getApiKeyScopeRequirement,
  canManageDeveloperHub,
  toPublicWebhookSubscription,
  validateWebhookTarget,
  postSafeWebhookJson
} from '../lib/developer-security.mjs';

test('API key scope validation accepts only supported, explicit grants', () => {
  assert.deepEqual(
    normalizeApiKeyScopes(['contacts:read', 'contacts:write', 'workflows:trigger']),
    ['contacts:read', 'contacts:write', 'workflows:trigger']
  );
  assert.deepEqual(normalizeApiKeyScopes(['contacts:read', 'contacts:read']), ['contacts:read']);
});

test('the full API-key scope catalogue is valid and the hard scope limit matches it', () => {
  assert.equal(API_KEY_SCOPES.length, 36);
  assert.deepEqual(normalizeApiKeyScopes(API_KEY_SCOPES), [...API_KEY_SCOPES]);
  assert.throws(
    () => normalizeApiKeyScopes([...API_KEY_SCOPES, 'contacts:read']),
    { code: 'INVALID_API_KEY_SCOPES' }
  );
});

test('API key scope validation rejects wildcard, all, empty and unknown scopes', () => {
  for (const scopes of [['*'], ['all'], [], ['contacts:manage'], ['unknown:write']]) {
    assert.throws(() => normalizeApiKeyScopes(scopes), { code: 'INVALID_API_KEY_SCOPES' });
  }
  assert.throws(() => normalizeApiKeyScopes('contacts:read'), { code: 'INVALID_API_KEY_SCOPES' });
});

test('API keys require exact scope grants and never honour wildcards', () => {
  const readKey = { apiKey: { id: 'key-1' }, scopes: ['contacts:read'] };
  assert.equal(hasApiKeyScope(readKey, 'contacts:read'), true);
  assert.equal(hasApiKeyScope(readKey, 'contacts:write'), false);
  assert.equal(hasApiKeyScope({ apiKey: { id: 'key-2' }, scopes: ['*'] }, 'contacts:read'), false);
  assert.equal(hasApiKeyScope({ apiKey: { id: 'key-3' }, scopes: ['all'] }, 'contacts:read'), false);
  assert.equal(hasApiKeyScope({ membership: { role: 'owner' } }, 'contacts:read'), false);
});

test('API key route classification is explicit and fails closed for unknown API routes', () => {
  assert.equal(getApiKeyScopeRequirement('GET', '/api/crm/contacts').requiredScope, 'contacts:read');
  assert.equal(getApiKeyScopeRequirement('POST', '/api/crm/contacts').requiredScope, 'contacts:write');
  assert.equal(getApiKeyScopeRequirement('GET', '/api/workflows').requiredScope, 'workflows:read');
  assert.equal(getApiKeyScopeRequirement('GET', '/api/workflows/runway').denied, true);
  assert.equal(getApiKeyScopeRequirement('POST', '/api/workflows/flow-1/trigger').requiredScope, 'workflows:trigger');
  assert.equal(getApiKeyScopeRequirement('POST', '/api/workflows/flow-1/run').requiredScope, 'workflows:trigger');
  assert.equal(getApiKeyScopeRequirement('POST', '/api/workflows/flow-1/run').alternatives.includes('workflows:execute'), true);
  assert.equal(getApiKeyScopeRequirement('POST', '/api/developers/keys').denied, true);
  assert.equal(getApiKeyScopeRequirement('GET', '/api/unmapped-private-route').denied, true);
  assert.equal(getApiKeyScopeRequirement('POST', '/api/v1/zapier/actions/create_contact').delegated, true);
});

test('only active human owners and admins can manage the Developer Hub', () => {
  assert.equal(canManageDeveloperHub({ membership: { role: 'owner', status: 'active' } }), true);
  assert.equal(canManageDeveloperHub({ membership: { role: 'admin', status: 'active' } }), true);
  assert.equal(canManageDeveloperHub({ membership: { role: 'member', status: 'active' } }), false);
  assert.equal(canManageDeveloperHub({ membership: { role: 'owner', status: 'suspended' } }), false);
  assert.equal(canManageDeveloperHub({
    apiKey: { id: 'key-1' },
    membership: { role: 'admin', status: 'active' }
  }), false);
});

test('public webhook projection omits signing secrets and internal tenant fields', () => {
  const result = toPublicWebhookSubscription({
    id: 'hook-1',
    agencyId: 'agency-private',
    locationId: 'location-private',
    url: 'https://hooks.example.net/operza',
    events: ['contact.created'],
    secret: 'whsec_super_secret',
    status: 'active',
    createdAt: '2026-12-19T00:00:00.000Z'
  });

  assert.deepEqual(result, {
    id: 'hook-1',
    url: 'https://hooks.example.net/operza',
    events: ['contact.created'],
    status: 'active',
    createdAt: '2026-12-19T00:00:00.000Z'
  });
  assert.equal(JSON.stringify(result).includes('whsec_super_secret'), false);
});

test('webhook target validation requires safe HTTPS and rejects private DNS answers', async () => {
  const safe = await validateWebhookTarget('https://hooks.example.net/receive', {
    resolveIp: async () => '93.184.216.34'
  });
  assert.equal(safe.hostname, 'hooks.example.net');
  assert.equal(safe.address, '93.184.216.34');

  await assert.rejects(
    validateWebhookTarget('http://hooks.example.net/receive'),
    { code: 'HTTPS_REQUIRED' }
  );
  await assert.rejects(
    validateWebhookTarget('https://localhost/receive'),
    { code: 'SSRF_PRIVATE_NETWORK_TARGET' }
  );
  await assert.rejects(
    validateWebhookTarget('https://hooks.example.net/receive', {
      resolveIp: async () => '127.0.0.1'
    }),
    { code: 'SSRF_PRIVATE_IP_TARGET' }
  );
});

test('safe webhook transport pins DNS to a validated IP and does not follow redirects', async () => {
  let requestOptions;
  let requestCount = 0;
  let requestBody = '';

  const requestFn = (options, onResponse) => {
    requestOptions = options;
    requestCount += 1;
    const request = new EventEmitter();
    request.write = chunk => { requestBody += String(chunk); };
    request.setTimeout = () => {};
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      const response = new EventEmitter();
      response.statusCode = 302;
      response.resume = () => {};
      onResponse(response);
      queueMicrotask(() => response.emit('end'));
    };
    return request;
  };

  const result = await postSafeWebhookJson(
    'https://hooks.example.net/path',
    { event: 'test.ping' },
    { 'X-Operza-Event': 'test.ping' },
    {
      resolveIp: async () => '93.184.216.34',
      requestFn
    }
  );

  assert.equal(result.statusCode, 302);
  assert.equal(requestCount, 1, 'Redirect responses must not cause a second request');
  assert.equal(requestOptions.hostname, 'hooks.example.net');
  assert.equal(requestOptions.servername, 'hooks.example.net');
  assert.equal(requestOptions.rejectUnauthorized, true);
  assert.equal(typeof requestOptions.lookup, 'function');
  assert.deepEqual(JSON.parse(requestBody), { event: 'test.ping' });
  const pinned = await new Promise((resolve, reject) => {
    requestOptions.lookup('hooks.example.net', {}, (error, address, family) => {
      if (error) reject(error);
      else resolve({ address, family });
    });
  });
  assert.deepEqual(pinned, { address: '93.184.216.34', family: 4 });
});
