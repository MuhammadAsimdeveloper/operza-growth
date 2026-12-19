import https from 'node:https';
import net from 'node:net';
import {
  assertSafeTargetUrl,
  isPrivateIpAddress,
  prePinDnsLookup
} from '../../../packages/platform-core/src/ssrf-defense.mjs';

export const API_KEY_SCOPES = Object.freeze([
  'contacts:read', 'contacts:write',
  'opportunities:read', 'opportunities:write',
  'calendars:read', 'calendars:write',
  'scheduling:read', 'scheduling:write',
  'appointments:read', 'appointments:write',
  'pipelines:read', 'pipelines:write',
  'funnels:read', 'funnels:write',
  'websites:read', 'websites:write',
  'orders:read', 'orders:write',
  'invoices:read', 'invoices:write',
  'payments:read', 'payments:write',
  'workflows:read', 'workflows:write', 'workflows:trigger',
  'forms:read', 'forms:write',
  'tasks:read', 'tasks:write',
  'workflows:execute',
  'communications:dispatch',
  'notifications:read', 'notifications:write',
  'calls:read',
  'webhooks:read', 'webhooks:manage'
]);

const ALLOWED_API_KEY_SCOPES = new Set(API_KEY_SCOPES);
const READ_METHODS = new Set(['GET', 'HEAD']);

function invalidScopes(message) {
  return Object.assign(new TypeError(message), { code: 'INVALID_API_KEY_SCOPES' });
}

export function normalizeApiKeyScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length === 0 || scopes.length > API_KEY_SCOPES.length) {
    throw invalidScopes(`At least one and no more than ${API_KEY_SCOPES.length} API-key scopes are required`);
  }

  const normalized = [];
  for (const rawScope of scopes) {
    if (typeof rawScope !== 'string') {
      throw invalidScopes('Every API-key scope must be a string');
    }
    const scope = rawScope.trim();
    if (!ALLOWED_API_KEY_SCOPES.has(scope)) {
      throw invalidScopes(`Unsupported API-key scope: ${scope || '(empty)'}`);
    }
    if (!normalized.includes(scope)) normalized.push(scope);
  }
  return normalized;
}

export function hasApiKeyScope(actor, requiredScope, alternativeScopes = []) {
  if (!actor?.apiKey) return false;
  const granted = Array.isArray(actor.scopes) ? actor.scopes : [];
  if (!granted.length) return false;
  if (granted.some(scope => !ALLOWED_API_KEY_SCOPES.has(scope))) return false;
  return [requiredScope, ...(Array.isArray(alternativeScopes) ? alternativeScopes : [])]
    .filter(Boolean)
    .some(scope => granted.includes(scope));
}

const ROUTE_SCOPE_RULES = [
  { prefixes: ['/api/crm/contacts', '/api/contacts'], read: 'contacts:read', write: 'contacts:write' },
  { prefixes: ['/api/crm/opportunities', '/api/opportunities'], read: 'opportunities:read', write: 'opportunities:write' },
  { prefixes: ['/api/crm/calendars', '/api/calendars'], read: 'calendars:read', write: 'calendars:write', alternatives: ['scheduling'] },
  { prefixes: ['/api/crm/appointments', '/api/appointments'], read: 'appointments:read', write: 'appointments:write', alternatives: ['scheduling'] },
  { prefixes: ['/api/crm/pipelines', '/api/pipelines'], read: 'pipelines:read', write: 'pipelines:write', alternatives: ['opportunities'] },
  { prefixes: ['/api/crm/websites', '/api/crm/funnels', '/api/websites', '/api/funnels'], read: 'funnels:read', write: 'funnels:write', alternatives: ['websites'] },
  { prefixes: ['/api/crm/orders', '/api/orders'], read: 'orders:read', write: 'orders:write', alternatives: ['payments'] },
  { prefixes: ['/api/crm/invoices', '/api/invoices'], read: 'invoices:read', write: 'invoices:write', alternatives: ['payments'] },
  { prefixes: ['/api/crm/payments', '/api/payments', '/api/ledger/'], read: 'payments:read', write: 'payments:write' },
  { prefixes: ['/api/forms', '/api/crm/forms'], read: 'forms:read', write: 'forms:write' }
];

export function getApiKeyScopeRequirement(method, pathname) {
  const verb = String(method || 'GET').toUpperCase();
  const path = String(pathname || '');

  if (path.startsWith('/api/developers/')) {
    return { denied: true, reason: 'DEVELOPER_HUB_REQUIRES_HUMAN_SESSION' };
  }
  if (path.startsWith('/api/v1/zapier/')) {
    return { delegated: true };
  }

  if (path.startsWith('/api/workflows')) {
    if (verb === 'POST' && /\/(trigger|execute|run)(\/|$)/.test(path)) {
      return { requiredScope: 'workflows:trigger', alternatives: ['workflows:write', 'workflows:execute'] };
    }
    return {
      requiredScope: READ_METHODS.has(verb) ? 'workflows:read' : 'workflows:write',
      alternatives: []
    };
  }

  const rule = ROUTE_SCOPE_RULES.find(candidate =>
    candidate.prefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`))
  );
  if (rule) {
    const read = READ_METHODS.has(verb);
    const requiredScope = read ? rule.read : rule.write;
    const alternatives = (rule.alternatives || []).map(name => `${name}:${read ? 'read' : 'write'}`);
    return { requiredScope, alternatives };
  }

  if (path.startsWith('/api/')) {
    return { denied: true, reason: 'UNKNOWN_OR_UNSCOPED_API_ROUTE' };
  }
  return { denied: false };
}

export function canManageDeveloperHub(actor) {
  if (!actor || actor.apiKey || actor.user?.isApiKey || actor.user?.isPlatformAdmin && actor.apiKey) {
    return false;
  }
  if (actor.user?.status && actor.user.status !== 'active') return false;
  const membership = actor.membership;
  if (!membership || membership.status !== 'active') return false;
  return membership.role === 'owner' || membership.role === 'admin';
}

export function toPublicWebhookSubscription(webhook) {
  if (!webhook || typeof webhook !== 'object') return null;
  return {
    id: webhook.id,
    url: webhook.url,
    events: Array.isArray(webhook.events) ? webhook.events : [],
    status: webhook.status,
    createdAt: webhook.createdAt
  };
}

export async function validateWebhookTarget(rawUrl, {
  resolveIp = prePinDnsLookup
} = {}) {
  const validated = assertSafeTargetUrl(rawUrl);
  const address = await resolveIp(validated.hostname);
  if (typeof address !== 'string' || !net.isIP(address)) {
    throw Object.assign(new Error('Webhook hostname did not resolve to a valid IP address'), {
      code: 'DNS_RESOLUTION_FAILED'
    });
  }
  if (isPrivateIpAddress(address)) {
    throw Object.assign(new Error('Webhook hostname resolved to a private or reserved IP address'), {
      code: 'SSRF_PRIVATE_IP_TARGET',
      resolvedIp: address
    });
  }
  return { ...validated, address };
}

/**
 * POST JSON to a user-configured webhook only after DNS validation.
 * The TLS connection is pinned to the validated IP while SNI/certificate
 * verification continue to use the original hostname. Redirects are not followed.
 */
export async function postSafeWebhookJson(rawUrl, payload, extraHeaders = {}, {
  resolveIp = prePinDnsLookup,
  requestFn = https.request,
  timeoutMs = 4000,
  maxBodyBytes = 1024 * 1024
} = {}) {
  const target = await validateWebhookTarget(rawUrl, { resolveIp });
  const parsed = new URL(target.url);
  const body = Buffer.from(JSON.stringify(payload ?? {}), 'utf8');
  if (body.byteLength > maxBodyBytes) {
    throw Object.assign(new Error('Webhook payload exceeds the configured size limit'), {
      code: 'WEBHOOK_PAYLOAD_TOO_LARGE'
    });
  }

  const family = net.isIP(target.address);
  const lookup = (_hostname, options, callback) => {
    let opts = options;
    let cb = callback;
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    if (opts?.all) {
      cb(null, [{ address: target.address, family }]);
      return;
    }
    cb(null, target.address, family);
  };

  const requestOptions = {
    protocol: 'https:',
    hostname: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 443,
    method: 'POST',
    path: `${parsed.pathname}${parsed.search}`,
    headers: {
      ...extraHeaders,
      'Content-Type': 'application/json',
      'Content-Length': String(body.byteLength),
      Host: parsed.host
    },
    lookup,
    servername: parsed.hostname,
    rejectUnauthorized: true,
    agent: false,
    timeout: timeoutMs
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };

    let request;
    try {
      request = requestFn(requestOptions, response => {
        response.resume?.();
        response.once?.('error', error => finish(reject, error));
        response.once?.('end', () => finish(resolve, { statusCode: response.statusCode || 0 }));
        if (!response.once && !response.on) {
          finish(resolve, { statusCode: response.statusCode || 0 });
        } else if (response.complete === true) {
          finish(resolve, { statusCode: response.statusCode || 0 });
        }
      });
    } catch (error) {
      finish(reject, error);
      return;
    }

    request.on('error', error => finish(reject, error));
    request.setTimeout?.(timeoutMs, () => {
      request.destroy?.(Object.assign(new Error('Webhook request timed out'), { code: 'WEBHOOK_TIMEOUT' }));
    });
    request.write(body);
    request.end();
  });
}
