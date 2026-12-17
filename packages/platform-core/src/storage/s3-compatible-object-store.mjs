import { createHash, createHmac } from 'node:crypto';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(key, value, encoding) {
  return createHmac('sha256', key).update(value).digest(encoding);
}

function encodePathSegment(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    '%' + char.charCodeAt(0).toString(16).toUpperCase()
  );
}

function encodeObjectPath(path) {
  return path.split('/').map(encodePathSegment).join('/');
}

function validTenantPart(value, label) {
  const part = String(value || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(part)) {
    throw Object.assign(new Error('Invalid ' + label + ' for object key.'), { code: 'INVALID_OBJECT_TENANT_KEY' });
  }
  return part;
}

export function createTenantMediaObjectKey({ agencyId, locationId, assetId, extension = 'bin' } = {}) {
  const agency = validTenantPart(agencyId, 'agency ID');
  const location = validTenantPart(locationId, 'location ID');
  const asset = validTenantPart(assetId, 'asset ID');
  const ext = String(extension || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'bin';
  return `agencies/${agency}/locations/${location}/media/${asset}.${ext}`;
}

export function createS3CompatibleObjectStorage(config = {}, {
  fetchImpl = globalThis.fetch,
  clock = () => new Date()
} = {}) {
  const endpoint = String(config.endpoint || '').trim();
  const bucket = String(config.bucket || '').trim();
  const region = String(config.region || 'us-east-1').trim();
  const accessKeyId = String(config.accessKeyId || '').trim();
  const secretAccessKey = String(config.secretAccessKey || '');
  const sessionToken = String(config.sessionToken || '');
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  if (typeof fetchImpl !== 'function') {
    throw Object.assign(new Error('Fetch is required for S3-compatible object storage.'), { code: 'OBJECT_STORAGE_FETCH_UNAVAILABLE' });
  }

  const endpointUrl = new URL(endpoint);
  if (!['https:', 'http:'].includes(endpointUrl.protocol)) {
    throw Object.assign(new Error('Object storage endpoint must use HTTPS or HTTP.'), { code: 'OBJECT_STORAGE_ENDPOINT_INVALID' });
  }
  if (endpointUrl.username || endpointUrl.password || endpointUrl.search || endpointUrl.hash) {
    throw Object.assign(new Error('Object storage endpoint must not embed credentials or query parameters.'), { code: 'OBJECT_STORAGE_ENDPOINT_INVALID' });
  }

  async function request(method, key, body = Buffer.alloc(0), contentType = 'application/octet-stream') {
    if (typeof key !== 'string' || !key || key.startsWith('/') || key.includes('..') || key.includes('\\')) {
      throw Object.assign(new Error('Invalid object key.'), { code: 'INVALID_OBJECT_KEY' });
    }
    const host = endpointUrl.host;
    const canonicalUri = (endpointUrl.pathname.replace(/\/$/, '') || '') +
      '/' + encodePathSegment(bucket) + '/' + encodeObjectPath(key);
    const date = clock();
    const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256(body);
    const canonicalHeaders = [
      'content-type:' + contentType.trim() + '\n',
      'host:' + host + '\n',
      'x-amz-content-sha256:' + payloadHash + '\n',
      'x-amz-date:' + amzDate + '\n',
      ...(sessionToken ? ['x-amz-security-token:' + sessionToken + '\n'] : [])
    ].join('');
    const signedHeaders = ['content-type', 'host', 'x-amz-content-sha256', 'x-amz-date', ...(sessionToken ? ['x-amz-security-token'] : [])].join(';');
    const canonicalRequest = [
      method,
      canonicalUri,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash
    ].join('\n');
    const scope = dateStamp + '/' + region + '/s3/aws4_request';
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      scope,
      sha256(canonicalRequest)
    ].join('\n');
    const kDate = hmac('AWS4' + secretAccessKey, dateStamp);
    const kRegion = hmac(kDate, region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = hmac(kSigning, stringToSign, 'hex');
    const headers = {
      'content-type': contentType,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    };
    if (sessionToken) headers['x-amz-security-token'] = sessionToken;
    const url = new URL(canonicalUri, endpointUrl.origin);
    const response = await fetchImpl(url, { method, headers, body: method === 'GET' ? undefined : body });
    if (!response.ok) {
      const providerCode = response.headers?.get?.('x-amz-error-code') || 'OBJECT_STORAGE_PROVIDER_ERROR';
      throw Object.assign(new Error('Object storage request failed (' + response.status + ').'), {
        code: providerCode,
        status: response.status
      });
    }
    return response;
  }

  return Object.freeze({
    provider: 's3-compatible',
    async putObject({ key, body, contentType = 'application/octet-stream' } = {}) {
      if (!Buffer.isBuffer(body) && !(body instanceof Uint8Array)) {
        throw Object.assign(new Error('Object body must be bytes.'), { code: 'OBJECT_BODY_INVALID' });
      }
      await request('PUT', key, Buffer.from(body), contentType);
      return { key, provider: 's3-compatible' };
    },
    async getObject({ key } = {}) {
      const response = await request('GET', key);
      return Buffer.from(await response.arrayBuffer());
    },
    async deleteObject({ key } = {}) {
      await request('DELETE', key);
      return { deleted: true };
    }
  });
}

export function createObjectStorageFromEnv(env = process.env, options = {}) {
  return createS3CompatibleObjectStorage({
    endpoint: env.OBJECT_STORAGE_ENDPOINT,
    bucket: env.OBJECT_STORAGE_BUCKET,
    region: env.OBJECT_STORAGE_REGION || 'us-east-1',
    accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.OBJECT_STORAGE_SECRET_ACCESS_KEY,
    sessionToken: env.OBJECT_STORAGE_SESSION_TOKEN
  }, options);
}
