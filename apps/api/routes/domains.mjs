/**
 * Phase 6 — Custom Domains, SSL Lifecycle & Public Host SSR Routes
 * Enforces TenantTx domain ownership, DNS TXT verification, SSL provisioning,
 * and verified-host-only public SSR rendering.
 */

import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';
import { checkActorPermission } from '../../../packages/platform-core/src/security/route-authz.mjs';
import { normaliseDnsAuthRecords, verifyEmailAuthDnsRecords } from '../../../packages/platform-core/src/communications/email-auth-dns.mjs';
import { createCustomDomainsRepository } from '../../../packages/db/lib/custom-domains-repository.mjs';
import { createSiteVersionsRepository } from '../../../packages/db/lib/site-versions-repository.mjs';
import { createSslProvisioningAdapter, resolvePublicHost } from '../../../packages/platform-core/src/domains/custom-domains.mjs';
import {
  renderPublishedSiteHtml,
  generateTenantSitemapXml,
  generateTenantRobotsTxt,
  createPublicPageCache
} from '../../../packages/platform-core/src/sites/ssr-renderer.mjs';

const domainsRepo = createCustomDomainsRepository();
const versionsRepo = createSiteVersionsRepository();
const pageCache = createPublicPageCache();

export function createDomainsRoutes({
  pgPool = null,
  sslAdapter = createSslProvisioningAdapter(),
  resolveTxt = undefined,
  resolveCname = undefined,
  sendJson,
  readBody,
  auditLog
} = {}) {
  return async function handleDomainsRoute({ method, pathname, req, res, agency, activeLocation, actor }) {
    if (!pgPool) {
      if (pathname.startsWith('/api/domains') || pathname.startsWith('/api/email-domains')) {
        return sendJson(res, 503, { error: 'PostgreSQL is required for custom domain lifecycle', code: 'PG_REQUIRED' });
      }
      return false;
    }

    const tenantCtx = {
      agencyId: agency?.id,
      locationId: activeLocation?.id,
      actorId: actor?.user?.id || actor?.id || 'system'
    };

    // Email-domain authentication records are supplied from the connected
    // email provider and checked against live DNS. This verifies records only;
    // it does not claim to configure SendGrid or guarantee mailbox placement.
    if (pathname.startsWith('/api/email-domains')) {
      const canManageEmailDomains = checkActorPermission(actor, 'domains:manage', ['agency:manage', 'settings:manage']);
      const canReadEmailDomains = checkActorPermission(actor, 'domains:read', ['domains:manage', 'agency:manage', 'settings:read']);
      if (method === 'GET' && pathname === '/api/email-domains') {
        if (!canReadEmailDomains) return sendJson(res, 403, { error: 'Email domain read permission required.', code: 'FORBIDDEN' });
        const domains = await runInTenantTx(pgPool, tenantCtx, async tx => {
          const result = await tx.query(
            `SELECT id, domain, provider, status, required_records, observed_records,
                    last_checked_at, last_error, created_at, updated_at
             FROM email_auth_domains
             WHERE agency_id=$1 AND location_id=$2
             ORDER BY domain ASC`,
            [tx.agencyId, tx.locationId]
          );
          return result.rows;
        });
        return sendJson(res, 200, { domains });
      }

      if (method === 'POST' && pathname === '/api/email-domains') {
        if (!canManageEmailDomains) return sendJson(res, 403, { error: 'Email domain management permission required.', code: 'FORBIDDEN' });
        const body = await readBody(req);
        try {
          const records = normaliseDnsAuthRecords(body?.domain, body?.requiredRecords);
          const domain = records[0] ? records[0].host.split('.').slice(-Math.max(2, String(body.domain).split('.').length)).join('.') : '';
          const saved = await runInTenantTx(pgPool, tenantCtx, async tx => {
            const result = await tx.query(
              `INSERT INTO email_auth_domains (
                agency_id, location_id, domain, provider, status, required_records
              ) VALUES ($1,$2,$3,'sendgrid','pending_dns',$4::jsonb)
              ON CONFLICT (agency_id, location_id, domain, provider)
              DO UPDATE SET required_records=EXCLUDED.required_records,
                            status='pending_dns', observed_records='[]'::jsonb,
                            last_checked_at=NULL, last_error=NULL, updated_at=now()
              RETURNING id, domain, provider, status, required_records, observed_records, updated_at`,
              [tx.agencyId, tx.locationId, domain, JSON.stringify(records)]
            );
            return result.rows[0];
          });
          auditLog?.('email_domain.dns_records_saved', actor, { domain: saved.domain, records: records.length });
          return sendJson(res, 201, { domain: saved, message: 'DNS records saved. Verify after adding the records at your DNS host.' });
        } catch (error) {
          return sendJson(res, 400, { error: error.message || 'Email domain could not be saved.', code: error.code || 'EMAIL_DOMAIN_SAVE_FAILED' });
        }
      }

      const verifyEmailDomainMatch = pathname.match(/^\/api\/email-domains\/([a-f0-9-]{36})\/verify$/i);
      if (method === 'POST' && verifyEmailDomainMatch) {
        if (!canManageEmailDomains) return sendJson(res, 403, { error: 'Email domain management permission required.', code: 'FORBIDDEN' });
        const domainId = verifyEmailDomainMatch[1];
        const domainRecord = await runInTenantTx(pgPool, tenantCtx, async tx => {
          const result = await tx.query(
            `SELECT id, domain, required_records, status
             FROM email_auth_domains
             WHERE agency_id=$1 AND location_id=$2 AND id=$3 LIMIT 1`,
            [tx.agencyId, tx.locationId, domainId]
          );
          return result.rows[0] || null;
        });
        if (!domainRecord) return sendJson(res, 404, { error: 'Email domain not found in the active workspace.', code: 'EMAIL_DOMAIN_NOT_FOUND' });
        let requiredRecords = domainRecord.required_records;
        if (typeof requiredRecords === 'string') {
          try { requiredRecords = JSON.parse(requiredRecords); } catch { requiredRecords = []; }
        }
        const verification = await verifyEmailAuthDnsRecords(requiredRecords || [], { resolveTxt, resolveCname });
        const status = verification.unavailable ? 'unavailable' : verification.verified ? 'verified' : 'failed';
        const updated = await runInTenantTx(pgPool, tenantCtx, async tx => {
          const result = await tx.query(
            `UPDATE email_auth_domains
             SET status=$4, observed_records=$5::jsonb,
                 last_checked_at=now(), last_error=$6, updated_at=now()
             WHERE agency_id=$1 AND location_id=$2 AND id=$3
             RETURNING id, domain, provider, status, required_records,
                       observed_records, last_checked_at, last_error, updated_at`,
            [
              tx.agencyId, tx.locationId, domainId, status,
              JSON.stringify(verification.observedRecords),
              verification.error || null
            ]
          );
          return result.rows[0] || null;
        });
        auditLog?.('email_domain.dns_verified', actor, { domainId, domain: domainRecord.domain, status });
        return sendJson(res, verification.verified ? 200 : verification.unavailable ? 503 : 422, {
          domain: updated,
          verified: verification.verified,
          unavailable: verification.unavailable,
          message: verification.verified
            ? 'All configured DNS authentication records match.'
            : verification.unavailable
              ? 'DNS lookup is currently unavailable. No verification claim was made.'
              : 'One or more required DNS records do not match yet.'
        });
      }
      return sendJson(res, 404, { error: 'Email domain endpoint not found.', code: 'EMAIL_DOMAIN_ROUTE_NOT_FOUND' });
    }

    if (method === 'GET' && pathname === '/api/domains') {
      const domains = await runInTenantTx(pgPool, tenantCtx, (tx) => domainsRepo.listDomains(tx));
      return sendJson(res, 200, { domains });
    }

    if (method === 'POST' && pathname === '/api/domains') {
      const body = await readBody(req);
      try {
        const domain = await runInTenantTx(pgPool, tenantCtx, (tx) =>
          domainsRepo.requestDomain(tx, {
            siteId: body?.siteId || null,
            hostname: body?.hostname,
            isPrimary: Boolean(body?.isPrimary)
          })
        );
        auditLog?.('domain.requested', actor, { domainId: domain.id, hostname: domain.hostname });
        return sendJson(res, 201, { domain });
      } catch (err) {
        const status = err?.code === 'DOMAIN_ALREADY_CLAIMED' ? 409 : 400;
        return sendJson(res, status, { error: err.message, code: err.code || 'DOMAIN_REQUEST_FAILED' });
      }
    }

    if (method === 'POST' && pathname.startsWith('/api/domains/') && pathname.endsWith('/verify')) {
      const domainId = pathname.replace('/api/domains/', '').replace('/verify', '').trim();
      try {
        const result = await runInTenantTx(pgPool, tenantCtx, (tx) =>
          domainsRepo.verifyDomain(tx, domainId, { resolveTxt })
        );
        if (!result.verified) {
          return sendJson(res, 422, { verified: false, code: result.code, error: result.reason });
        }
        auditLog?.('domain.verified', actor, { domainId, hostname: result.domain.hostname });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 404, { error: err.message, code: err.code || 'DOMAIN_NOT_FOUND' });
      }
    }

    if (method === 'POST' && pathname.startsWith('/api/domains/') && pathname.endsWith('/ssl')) {
      const domainId = pathname.replace('/api/domains/', '').replace('/ssl', '').trim();
      try {
        const result = await runInTenantTx(pgPool, tenantCtx, (tx) =>
          domainsRepo.provisionSsl(tx, domainId, { sslAdapter })
        );
        if (!result.ok) {
          return sendJson(res, 422, result);
        }
        pageCache.invalidateHost(result.domain.hostname);
        auditLog?.('domain.ssl_active', actor, { domainId, hostname: result.domain.hostname });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message, code: err.code || 'SSL_PROVISION_FAILED' });
      }
    }

    if (method === 'DELETE' && pathname.startsWith('/api/domains/')) {
      const domainId = pathname.replace('/api/domains/', '').trim();
      const removed = await runInTenantTx(pgPool, tenantCtx, (tx) => domainsRepo.disconnectDomain(tx, domainId));
      if (!removed) return sendJson(res, 404, { error: 'Domain not found' });
      pageCache.invalidateHost(removed.hostname);
      auditLog?.('domain.disconnected', actor, { domainId, hostname: removed.hostname });
      return sendJson(res, 200, { domain: removed });
    }

    return false;
  };
}

export {
  resolvePublicHost,
  renderPublishedSiteHtml,
  generateTenantSitemapXml,
  generateTenantRobotsTxt,
  createPublicPageCache,
  versionsRepo
};
