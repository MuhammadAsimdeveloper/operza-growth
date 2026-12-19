/**
 * ============================================================================
 * Operza Integrations Hub 2.0 Router — TenantTx & Connector SDK 2.0 Boundary
 * ============================================================================
 */

import { randomUUID } from 'node:crypto';
import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';
import { createIntegrations2Repository } from '../../../packages/db/lib/integrations-2-repository.mjs';
import { createConnectorSdkV2 } from '../../../packages/platform-core/src/connector-sdk-v2.mjs';
import { verifyWebhookSignature } from '../../../packages/platform-core/src/webhook-platform-v2.mjs';
import { evaluateIntegrationHealth } from '../../../packages/platform-core/src/cross-platform-events.mjs';
import { checkActorPermission } from '../../../packages/platform-core/src/security/route-authz.mjs';

const integrationsRepo = createIntegrations2Repository();
const connectorSdk = createConnectorSdkV2();

function checkScope(actor, requiredScope) {
  return checkActorPermission(actor, requiredScope);
}

export async function handleIntegrations2Routes(req, res, ctx) {
  const {
    method,
    pathname,
    url,
    actor,
    agency,
    activeLocation,
    pgPool,
    readBody,
    sendJson,
    auditLog,
    secretResolver,
    providerAdapterRegistry
  } = ctx;

  if (!pathname.startsWith('/api/integrations/v2/')) {
    return false;
  }

  const subPath = pathname.replace(/^\/api\/integrations\/v2/, '');
  const tenantCtx = {
    agencyId: agency?.id,
    locationId: activeLocation?.id,
    actorId: actor?.user?.id || actor?.id || 'system'
  };

  // 1. Connector Catalog
  if (method === 'GET' && subPath === '/catalog') {
    const category = url?.searchParams?.get('category') || 'all';
    const search = url?.searchParams?.get('search') || '';
    const connectors = connectorSdk.list({ category, search });
    sendJson(res, 200, { count: connectors.length, connectors });
    return true;
  }

  // 2. Workflow Node Export
  if (method === 'GET' && subPath === '/workflow-nodes') {
    const nodes = connectorSdk.exportWorkflowNodes({ grantedScopes: actor?.scopes || null });
    sendJson(res, 200, { count: nodes.length, nodes });
    return true;
  }

  // 3. Integration Observability Metrics
  if (method === 'GET' && subPath === '/metrics') {
    if (!checkScope(actor, 'integrations:read')) {
      sendJson(res, 403, { error: 'Insufficient scope: integrations:read', code: 'INSUFFICIENT_SCOPES' });
      return true;
    }
    if (pgPool) {
      const metrics = await runInTenantTx(pgPool, tenantCtx, tx => integrationsRepo.getIntegrationMetrics(tx));
      sendJson(res, 200, metrics);
      return true;
    }
    sendJson(res, 200, {
      connections: { total: 0, active: 0, degraded: 0 },
      webhookEvents: { total_events: 0, dead_letter_count: 0 },
      openSyncConflicts: 0
    });
    return true;
  }

  // 3b. Integration Health & Diagnostics
  if (method === 'GET' && subPath === '/health') {
    if (!checkScope(actor, 'integrations:read')) {
      sendJson(res, 403, { error: 'Insufficient scope: integrations:read', code: 'INSUFFICIENT_SCOPES' });
      return true;
    }
    const liveProvidersEnabled = process.env.OPERZA_LIVE_MESSAGING === 'true' || process.env.LIVE_PROVIDER_TESTS === 'true';
    if (pgPool) {
      const data = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        const connections = await integrationsRepo.listConnections(tx, {});
        const webhookEvents = await integrationsRepo.listWebhookEvents(tx);
        return evaluateIntegrationHealth({ connections, webhookEvents, liveProvidersEnabled });
      });
      sendJson(res, 200, data);
      return true;
    }
    const memConns = (ctx.state?.integrations || ctx.state?.records?.integrations || []).filter(
      c => !c.agencyId || c.agencyId === agency?.id
    );
    sendJson(res, 200, evaluateIntegrationHealth({ connections: memConns, webhookEvents: [], liveProvidersEnabled }));
    return true;
  }

  // 4. Connections CRUD & Lifecycle
  if (subPath === '/connections') {
    if (method === 'GET') {
      if (!checkScope(actor, 'integrations:read')) {
        sendJson(res, 403, { error: 'Insufficient scope: integrations:read', code: 'INSUFFICIENT_SCOPES' });
        return true;
      }
      if (!pgPool) {
        sendJson(res, 200, { connections: [] });
        return true;
      }
      const connectorId = url?.searchParams?.get('connectorId') || null;
      const connections = await runInTenantTx(pgPool, tenantCtx, tx => integrationsRepo.listConnections(tx, { connectorId }));
      sendJson(res, 200, { connections });
      return true;
    }

    if (method === 'POST') {
      if (!checkScope(actor, 'integrations:write')) {
        sendJson(res, 403, { error: 'Insufficient scope: integrations:write', code: 'INSUFFICIENT_SCOPES' });
        return true;
      }
      const body = await readBody(req);
      const spec = connectorSdk.get(body?.connectorId);
      if (!spec) {
        sendJson(res, 400, { error: 'Unknown connectorId', code: 'UNKNOWN_CONNECTOR' });
        return true;
      }
      if (!pgPool) {
        sendJson(res, 503, { error: 'PostgreSQL required for durable connection storage', code: 'PG_REQUIRED' });
        return true;
      }
      const adapter = providerAdapterRegistry?.get?.(spec.provider);
      if (!adapter || typeof adapter.verify !== 'function') {
        sendJson(res, 501, {
          error: 'This connector has no implemented credential-verification adapter.',
          code: 'CONNECTOR_ADAPTER_UNAVAILABLE'
        });
        return true;
      }
      const credential = body?.credential;
      if (typeof credential !== 'string' || credential.trim().length < 8 || credential.length > 8192) {
        sendJson(res, 400, { error: 'A valid provider credential is required', code: 'PROVIDER_CREDENTIAL_REQUIRED' });
        return true;
      }
      if (!secretResolver || typeof secretResolver.store !== 'function') {
        sendJson(res, 503, { error: 'Encrypted secret storage is unavailable', code: 'SECRET_VAULT_UNAVAILABLE' });
        return true;
      }

      const connectionId = randomUUID();
      const secretRef = 'vault:' + agency.id + '/' + activeLocation.id + '/integration-' + connectionId;
      try {
        await secretResolver.store(secretRef, credential.trim());
        const conn = await runInTenantTx(pgPool, tenantCtx, tx =>
          integrationsRepo.createConnection(tx, {
            id: connectionId,
            connectorId: spec.id,
            provider: spec.provider,
            accountLabel: body?.accountLabel || spec.name,
            authStrategy: spec.authStrategy,
            status: 'pending',
            readinessLevel: spec.readinessLevel,
            vaultSecretRef: secretRef,
            grantedScopes: spec.requiredScopes,
            config: body?.config || {},
            createdBy: tenantCtx.actorId
          })
        );
        auditLog?.('integrations.v2.connection_pending_verification', actor, {
          id: conn.id, connectorId: spec.id
        });
        sendJson(res, 201, { connection: conn, verificationRequired: true });
      } catch (err) {
        await secretResolver.delete(secretRef).catch(() => false);
        sendJson(res, 500, { error: 'Could not store integration connection', code: 'CONNECTION_CREATE_FAILED' });
      }
      return true;
    }
  }

  const connActionMatch = subPath.match(/^\/connections\/([^/]+)\/(test|disconnect)$/);
  if (method === 'POST' && connActionMatch) {
    if (!checkScope(actor, 'integrations:write')) {
      sendJson(res, 403, { error: 'Insufficient scope: integrations:write', code: 'INSUFFICIENT_SCOPES' });
      return true;
    }
    const [, connectionId, action] = connActionMatch;
    if (!pgPool) {
      sendJson(res, 503, { error: 'PostgreSQL required', code: 'PG_REQUIRED' });
      return true;
    }
    if (!secretResolver) {
      sendJson(res, 503, { error: 'Encrypted secret storage is unavailable', code: 'SECRET_VAULT_UNAVAILABLE' });
      return true;
    }

    const existing = await runInTenantTx(pgPool, tenantCtx, tx =>
      integrationsRepo.getConnectionForVerification(tx, connectionId)
    );
    if (!existing) {
      sendJson(res, 404, { error: 'Connection not found', code: 'CONNECTION_NOT_FOUND' });
      return true;
    }

    if (action === 'disconnect') {
      if (existing.vaultSecretRef) await secretResolver.delete(existing.vaultSecretRef);
      const updated = await runInTenantTx(pgPool, tenantCtx, tx =>
        integrationsRepo.updateConnectionStatus(tx, connectionId, {
          status: 'disconnected',
          lastErrorCode: null,
          lastTestedAt: new Date().toISOString()
        })
      );
      auditLog?.('integrations.v2.disconnected', actor, { id: connectionId });
      sendJson(res, 200, { connection: updated });
      return true;
    }

    const spec = connectorSdk.get(existing.connectorId);
    const adapter = providerAdapterRegistry?.get?.(existing.provider || spec?.provider);
    if (!adapter || typeof adapter.verify !== 'function') {
      const updated = await runInTenantTx(pgPool, tenantCtx, tx =>
        integrationsRepo.updateConnectionStatus(tx, connectionId, {
          status: 'error',
          lastErrorCode: 'CONNECTOR_ADAPTER_UNAVAILABLE',
          lastTestedAt: new Date().toISOString()
        })
      );
      sendJson(res, 501, {
        error: 'This connector has no implemented credential-verification adapter.',
        code: 'CONNECTOR_ADAPTER_UNAVAILABLE',
        connection: updated
      });
      return true;
    }

    let credential = null;
    try {
      credential = existing.vaultSecretRef
        ? await secretResolver.resolve(existing.vaultSecretRef)
        : null;
    } catch {
      credential = null;
    }
    if (!credential) {
      const updated = await runInTenantTx(pgPool, tenantCtx, tx =>
        integrationsRepo.updateConnectionStatus(tx, connectionId, {
          status: 'error',
          lastErrorCode: 'PROVIDER_CREDENTIAL_MISSING',
          lastTestedAt: new Date().toISOString()
        })
      );
      sendJson(res, 409, {
        error: 'The encrypted provider credential is missing or unreadable.',
        code: 'PROVIDER_CREDENTIAL_MISSING',
        connection: updated
      });
      return true;
    }

    let verification;
    try {
      verification = await adapter.verify({ secret: credential, config: existing.config || {} });
    } catch (err) {
      verification = { verified: false, code: err?.code || 'PROVIDER_VERIFICATION_FAILED' };
    }
    const verified = verification?.verified === true;
    const updated = await runInTenantTx(pgPool, tenantCtx, tx =>
      integrationsRepo.updateConnectionStatus(tx, connectionId, {
        status: verified ? 'active' : 'error',
        lastErrorCode: verified ? null : (verification?.code || 'PROVIDER_VERIFICATION_FAILED'),
        lastTestedAt: new Date().toISOString()
      })
    );
    auditLog?.(verified ? 'integrations.v2.connection_verified' : 'integrations.v2.connection_verification_failed', actor, {
      id: connectionId,
      connectorId: existing.connectorId,
      resultCode: verified ? null : (verification?.code || 'PROVIDER_VERIFICATION_FAILED')
    });
    sendJson(res, verified ? 200 : 422, {
      connection: updated,
      verification: {
        verified,
        code: verification?.code || null,
        externalAccountId: verification?.accountId || null
      }
    });
    return true;
  }

  // 5. Webhook Events & Signed Ingest
  if (method === 'GET' && subPath === '/webhooks/events') {
    if (!checkScope(actor, 'integrations:read')) {
      sendJson(res, 403, { error: 'Insufficient scope: integrations:read', code: 'INSUFFICIENT_SCOPES' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 200, { events: [] });
      return true;
    }
    const events = await runInTenantTx(pgPool, tenantCtx, tx => integrationsRepo.listWebhookEvents(tx));
    sendJson(res, 200, { events });
    return true;
  }

  const ingestMatch = subPath.match(/^\/webhooks\/ingest\/([^/]+)$/);
  if (method === 'POST' && ingestMatch) {
    const provider = ingestMatch[1];
    const body = await readBody(req);
    const sigHeader = req.headers['x-operza-signature'];
    const webhookSecret = process.env.OPERZA_WEBHOOK_INGEST_SECRET || '';
    if (webhookSecret) {
      const check = verifyWebhookSignature({
        rawBody: JSON.stringify(body || {}),
        signatureHeader: sigHeader,
        secret: webhookSecret
      });
      if (!check.valid) {
        sendJson(res, 401, { error: 'Invalid webhook signature', code: check.code });
        return true;
      }
    }
    if (!pgPool) {
      sendJson(res, 202, { accepted: true, deduplicated: false });
      return true;
    }
    const resEv = await runInTenantTx(pgPool, tenantCtx, tx =>
      integrationsRepo.recordWebhookEvent(tx, {
        provider,
        providerEventId: body?.providerEventId || body?.id,
        eventType: body?.eventType || 'webhook.event',
        payload: body?.payload || body || {}
      })
    );
    sendJson(res, 202, resEv);
    return true;
  }

  // 6. Sync Jobs & Conflicts
  if (subPath === '/sync/jobs') {
    if (!pgPool) {
      sendJson(res, 200, { jobs: [] });
      return true;
    }
    if (method === 'GET') {
      const jobs = await runInTenantTx(pgPool, tenantCtx, tx => integrationsRepo.listSyncJobs(tx));
      sendJson(res, 200, { jobs });
      return true;
    }
    if (method === 'POST') {
      const body = await readBody(req);
      const job = await runInTenantTx(pgPool, tenantCtx, tx => integrationsRepo.createSyncJob(tx, body || {}));
      sendJson(res, 201, { job });
      return true;
    }
  }

  if (method === 'GET' && subPath === '/sync/conflicts') {
    if (!pgPool) {
      sendJson(res, 200, { conflicts: [] });
      return true;
    }
    const conflicts = await runInTenantTx(pgPool, tenantCtx, tx => integrationsRepo.listSyncConflicts(tx));
    sendJson(res, 200, { conflicts });
    return true;
  }

  return false;
}
