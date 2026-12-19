import test from 'node:test';
import assert from 'node:assert/strict';
import { handleIntegrations2Routes } from '../routes/integrations2.mjs';

const agencyId = '11111111-1111-4111-8111-111111111111';
const locationId = '22222222-2222-4222-8222-222222222222';

function createPool() {
  const rows = new Map();
  return {
    rows,
    async connect() {
      return {
        async query(sql, params = []) {
          const statement = String(sql).replace(/\s+/g, ' ').trim();
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) return { rows: [], rowCount: 0 };
          if (statement.startsWith('SELECT set_config')) return { rows: [], rowCount: 1 };
          if (statement.startsWith('INSERT INTO integration_connections')) {
            const [
              id, agency_id, location_id, connector_id, provider, account_label,
              external_account_id, auth_strategy, status, readiness_level, vault_secret_ref,
              granted_scopes, config_json, token_expires_at, created_by
            ] = params;
            const row = {
              id, agency_id, location_id, connector_id, provider, account_label,
              external_account_id, auth_strategy, status, readiness_level, vault_secret_ref,
              granted_scopes, config_json, token_expires_at, created_by,
              circuit_state: 'closed', failure_count: 0, created_at: new Date(), updated_at: new Date()
            };
            rows.set(id, row);
            return { rows: [row], rowCount: 1 };
          }
          if (statement.startsWith('SELECT * FROM integration_connections')) {
            const [a, l, id] = params;
            const row = rows.get(id);
            return { rows: row && row.agency_id === a && row.location_id === l ? [row] : [], rowCount: row ? 1 : 0 };
          }
          if (statement.startsWith('SELECT id, agency_id, location_id, body, created_at, updated_at FROM location_records')) {
            const [a, l, id, collection] = params;
            if (collection !== 'contacts') return { rows: [], rowCount: 0 };
            return {
              rows: [{
                id, agency_id: a, location_id: l,
                body: JSON.stringify({ firstName: 'Ava', lastName: 'Khan', email: 'ava@example.com', phone: '+15551234567', company: 'Operza' }),
                created_at: new Date(), updated_at: new Date()
              }],
              rowCount: 1
            };
          }
          if (statement.startsWith('INSERT INTO integration_contact_links')) {
            const [id, agency_id, location_id, connection_id, local_record_id, external_record_id, external_record_type, sync_direction, sync_status, metadata_json] = params;
            const row = {
              id, agency_id, location_id, connection_id, local_record_id, external_record_id,
              external_record_type, sync_direction, sync_status,
              metadata_json: JSON.parse(metadata_json), last_synced_at: new Date()
            };
            return { rows: [row], rowCount: 1 };
          }
          if (statement.startsWith('UPDATE integration_connections')) {
            const [status, lastErrorCode, lastTestedAt, a, l, id] = params;
            const row = rows.get(id);
            if (!row || row.agency_id !== a || row.location_id !== l) return { rows: [], rowCount: 0 };
            row.status = status;
            row.last_error_code = lastErrorCode;
            row.last_tested_at = lastTestedAt || row.last_tested_at;
            row.updated_at = new Date();
            if (['revoked', 'disconnected'].includes(status)) row.revoked_at = new Date();
            return { rows: [row], rowCount: 1 };
          }
          throw new Error('Unexpected SQL in integration test: ' + statement);
        },
        release() {}
      };
    }
  };
}

function exchange({ method, pathname, body = {} }) {
  let status = 200;
  let payload = null;
  const req = { method, url: pathname, headers: { host: 'localhost:4000' } };
  const res = {};
  return {
    req,
    res,
    readBody: async () => body,
    sendJson: (_res, code, data) => { status = code; payload = data; },
    getResult: () => ({ status, body: payload })
  };
}

function context({ pool, secrets, verify, dispatch = async () => ({ ok: true }), providerKey = 'hubspot.crm' }) {
  const providerAdapterRegistry = {
    get: key => key === providerKey ? { verify, dispatch } : null
  };
  return {
    method: 'POST',
    pathname: '/api/integrations/v2/connections',
    url: new URL('http://localhost:4000/api/integrations/v2/connections'),
    actor: {
      user: { id: 'owner-1', role: 'owner', status: 'active' },
      scopes: ['integrations:read', 'integrations:write']
    },
    agency: { id: agencyId },
    activeLocation: { id: locationId },
    pgPool: pool,
    readBody: async () => ({}),
    sendJson: () => {},
    secretResolver: {
      async store(ref, value) { secrets.set(ref, value); return ref; },
      async resolve(ref) { return secrets.get(ref) || null; },
      async delete(ref) { return secrets.delete(ref); }
    },
    providerAdapterRegistry,
    auditLog: () => {}
  };
}

test('Integration connection stays pending until HubSpot verifies the encrypted credential', async () => {
  const pool = createPool();
  const secrets = new Map();
  let verifiedSecret = null;
  const ctx = context({
    pool, secrets,
    verify: async ({ secret, config }) => {
      verifiedSecret = secret;
      assert.deepEqual(config, {});
      return { verified: true, accountId: 'hubspot-portal-123' };
    }
  });
  const create = exchange({
    method: 'POST',
    pathname: '/api/integrations/v2/connections',
    body: {
      connectorId: 'hubspot',
      accountLabel: 'Sales CRM',
      credential: 'hs_service_key_test_12345678901234567890,
      config: {}
    }
  });
  await handleIntegrations2Routes(create.req, create.res, {
    ...ctx,
    method: 'POST',
    pathname: '/api/integrations/v2/connections',
    readBody: create.readBody,
    sendJson: create.sendJson
  });
  const created = create.getResult();
  assert.equal(created.status, 201);
  assert.equal(created.body.connection.status, 'pending');
  assert.equal(created.body.connection.hasSecretRef, true);
  assert.equal(Object.hasOwn(created.body.connection, 'vaultSecretRef'), false);
  assert.equal(secrets.size, 1);

  const connectionId = created.body.connection.id;
  const verify = exchange({
    method: 'POST',
    pathname: '/api/integrations/v2/connections/' + connectionId + '/test'
  });
  await handleIntegrations2Routes(verify.req, verify.res, {
    ...ctx,
    method: 'POST',
    pathname: '/api/integrations/v2/connections/' + connectionId + '/test',
    readBody: verify.readBody,
    sendJson: verify.sendJson
  });
  const result = verify.getResult();
  assert.equal(result.status, 200);
  assert.equal(result.body.connection.status, 'active');
  assert.equal(result.body.verification.verified, true);
  assert.equal(verifiedSecret, 'hs_service_key_test_12345678901234567890);
  assert.equal(JSON.stringify(result.body).includes(verifiedSecret), false);
  assert.equal(JSON.stringify(result.body).includes([...secrets.keys()][0]), false);
});

test('Integration connection never becomes active when provider credential verification fails', async () => {
  const pool = createPool();
  const secrets = new Map();
  const ctx = context({
    pool, secrets,
    verify: async () => ({ verified: false, code: 'PROVIDER_AUTH_FAILED', httpStatus: 401 })
  });
  const create = exchange({
    method: 'POST',
    pathname: '/api/integrations/v2/connections',
    body: { connectorId: 'hubspot', credential: 'hs_service_key_test_12345678901234567890 }
  });
  await handleIntegrations2Routes(create.req, create.res, {
    ...ctx, method: 'POST', pathname: '/api/integrations/v2/connections',
    readBody: create.readBody, sendJson: create.sendJson
  });
  const id = create.getResult().body.connection.id;

  const verify = exchange({
    method: 'POST',
    pathname: '/api/integrations/v2/connections/' + id + '/test'
  });
  await handleIntegrations2Routes(verify.req, verify.res, {
    ...ctx, method: 'POST',
    pathname: '/api/integrations/v2/connections/' + id + '/test',
    readBody: verify.readBody, sendJson: verify.sendJson
  });
  assert.equal(verify.getResult().status, 422);
  assert.equal(verify.getResult().body.connection.status, 'error');
  assert.equal(verify.getResult().body.connection.lastErrorCode, 'PROVIDER_AUTH_FAILED');
});

test('HubSpot contact sync requires an active connection and persists the provider record link', async () => {
  const pool = createPool();
  const secrets = new Map();
  const localContactId = '33333333-3333-4333-8333-333333333333';
  let dispatchPayload;
  const ctx = context({
    pool,
    secrets,
    verify: async () => ({ verified: true }),
    dispatch: async ({ secret, payload }) => {
      assert.equal(secret, 'hs_service_key_test_12345678901234567890');
      dispatchPayload = payload;
      return { ok: true, providerAccepted: true, providerRecordId: 'hubspot-contact-789', operation: 'created' };
    }
  });
  const create = exchange({
    method: 'POST',
    pathname: '/api/integrations/v2/connections',
    body: { connectorId: 'hubspot', credential: 'hs_service_key_test_12345678901234567890' }
  });
  await handleIntegrations2Routes(create.req, create.res, {
    ...ctx, method: 'POST', pathname: '/api/integrations/v2/connections',
    readBody: create.readBody, sendJson: create.sendJson
  });
  const connectionId = create.getResult().body.connection.id;
  const verify = exchange({
    method: 'POST', pathname: '/api/integrations/v2/connections/' + connectionId + '/test'
  });
  await handleIntegrations2Routes(verify.req, verify.res, {
    ...ctx, method: 'POST', pathname: '/api/integrations/v2/connections/' + connectionId + '/test',
    readBody: verify.readBody, sendJson: verify.sendJson
  });
  assert.equal(verify.getResult().status, 200);

  const sync = exchange({
    method: 'POST',
    pathname: '/api/integrations/v2/connections/' + connectionId + '/contacts/upsert',
    body: { contactId: localContactId }
  });
  await handleIntegrations2Routes(sync.req, sync.res, {
    ...ctx,
    method: 'POST',
    pathname: '/api/integrations/v2/connections/' + connectionId + '/contacts/upsert',
    readBody: sync.readBody,
    sendJson: sync.sendJson
  });
  const result = sync.getResult();
  assert.equal(result.status, 200);
  assert.equal(result.body.synced, true);
  assert.equal(result.body.providerRecordId, 'hubspot-contact-789');
  assert.deepEqual(dispatchPayload, {
    action: 'upsert_contact',
    email: 'ava@example.com',
    firstName: 'Ava',
    lastName: 'Khan',
    phone: '+15551234567',
    company: 'Operza'
  });
});
