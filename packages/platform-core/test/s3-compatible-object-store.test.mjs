import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createS3CompatibleObjectStorage,
  createTenantMediaObjectKey,
  createObjectStorageFromEnv
} from '../src/storage/s3-compatible-object-store.mjs';

const fixedDate = () => new Date('2026-12-17T12:34:56.000Z');

test('tenant media keys are namespaced by agency and location and reject traversal', () => {
  assert.equal(
    createTenantMediaObjectKey({
      agencyId: 'agency-1',
      locationId: 'location-1',
      assetId: 'asset-1',
      extension: 'PNG'
    }),
    'agencies/agency-1/locations/location-1/media/asset-1.png'
  );
  assert.throws(() => createTenantMediaObjectKey({
    agencyId: '../agency',
    locationId: 'location-1',
    assetId: 'asset-1'
  }), { code: 'INVALID_OBJECT_TENANT_KEY' });
});

test('S3-compatible object storage signs and sends tenant media requests with SigV4', async () => {
  const calls = [];
  const storage = createS3CompatibleObjectStorage({
    endpoint: 'https://objects.example.test',
    bucket: 'operza-media',
    region: 'us-east-1',
    accessKeyId: 'test-access-key',
    secretAccessKey: 'test-secret-key'
  }, {
    clock: fixedDate,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return {
        ok: true,
        headers: { get: () => null },
        async arrayBuffer() { return Buffer.from('file bytes'); }
      };
    }
  });

  const key = createTenantMediaObjectKey({
    agencyId: 'agency-1', locationId: 'location-1', assetId: 'asset-1', extension: 'jpg'
  });
  const saved = await storage.putObject({
    key,
    body: Buffer.from('file bytes'),
    contentType: 'image/jpeg'
  });
  assert.equal(saved.key, key);
  assert.equal(calls[0].options.method, 'PUT');
  assert.match(calls[0].url, /operza-media\/agencies\/agency-1\/locations\/location-1\/media\/asset-1\.jpg$/);
  assert.match(calls[0].options.headers.authorization, /^AWS4-HMAC-SHA256 Credential=test-access-key\//);
  assert.equal(calls[0].options.headers['x-amz-date'], '20261217T123456Z');
  assert.equal(calls[0].options.headers['x-amz-content-sha256'].length, 64);

  const loaded = await storage.getObject({ key });
  assert.equal(loaded.toString(), 'file bytes');
  assert.equal(calls[1].options.method, 'GET');
  await storage.deleteObject({ key });
  assert.equal(calls[2].options.method, 'DELETE');
});

test('object storage rejects non-tenant and traversal object keys and bad endpoints', async () => {
  const storage = createS3CompatibleObjectStorage({
    endpoint: 'https://objects.example.test',
    bucket: 'operza-media',
    accessKeyId: 'key',
    secretAccessKey: 'secret'
  }, { fetchImpl: async () => ({ ok: true, headers: { get: () => null } }) });
  await assert.rejects(storage.getObject({ key: '../outside' }), { code: 'INVALID_OBJECT_KEY' });
  assert.throws(() => createS3CompatibleObjectStorage({
    endpoint: 'https://user:pass@objects.example.test',
    bucket: 'bucket',
    accessKeyId: 'key',
    secretAccessKey: 'secret'
  }), { code: 'OBJECT_STORAGE_ENDPOINT_INVALID' });
});

test('storage factory stays unavailable until all mandatory credentials exist', () => {
  assert.equal(createS3CompatibleObjectStorage({}), null);
  assert.equal(createObjectStorageFromEnv({
    OBJECT_STORAGE_ENDPOINT: 'https://objects.example.test',
    OBJECT_STORAGE_BUCKET: 'bucket',
    OBJECT_STORAGE_ACCESS_KEY_ID: 'key'
  }), null);
});
