import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';
import { createSites2Repository } from '../../../packages/db/lib/sites-2-repository.mjs';
import { STARTER_TEMPLATES, SITE_COMPONENT_LIBRARY, validatePageSchema } from '../../../packages/platform-core/src/sites-2-0.mjs';
import { parseStructuredDraft, validateAiSitePageDraft } from '../../../packages/platform-core/src/ai/content-drafts.mjs';
import { createAi2Repository } from '../../../packages/db/lib/ai-2-repository.mjs';
import { checkActorPermission } from '../../../packages/platform-core/src/security/route-authz.mjs';

const repo = createSites2Repository();
const aiRepo = createAi2Repository();

export async function handleSites2Routes({ req, res, pathname, method, ctx }) {
  if (!pathname.startsWith('/api/sites/v2')) return false;

  const { pgPool, agency, activeLocation, actor, readBody, sendJson } = ctx;
  if (!agency || !activeLocation) {
    sendJson(res, 401, { error: 'Authentication required' });
    return true;
  }

  // AI-generated site pages are returned as editable drafts. They are never
  // written to the page table or published by this endpoint.
  if (method === 'POST' && pathname === '/api/sites/v2/ai/draft') {
    if (!checkActorPermission(actor, 'sites:write', ['websites:write', 'sites:manage'])) {
      sendJson(res, 403, { error: 'Sites write permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 503, { error: 'AI site drafts require PostgreSQL so usage can be attributed to the active agency.', code: 'AI_USAGE_STORAGE_UNAVAILABLE' });
      return true;
    }
    const body = await readBody(req);
    const brief = String(body?.brief || '').trim();
    if (brief.length < 20 || brief.length > 5000) {
      sendJson(res, 400, { error: 'Provide a site brief between 20 and 5,000 characters.', code: 'INVALID_AI_BRIEF' });
      return true;
    }
    const gateway = ctx.aiProviderGateway;
    const candidates = gateway?.listModels?.().filter(item =>
      item.available && item.capabilities?.textGeneration
    ) || [];
    const selected = candidates.find(item =>
      (!body?.providerId || item.provider === body.providerId) &&
      (!body?.modelId || item.id === body.modelId)
    );
    if (!selected || typeof gateway?.complete !== 'function') {
      sendJson(res, 503, {
        error: 'No configured text-generation provider is available for Sites AI. Connect and verify a provider first.',
        code: 'AI_PROVIDER_UNAVAILABLE'
      });
      return true;
    }

    const tenantCtx = {
      agencyId: agency.id,
      locationId: activeLocation.id,
      actorId: actor?.user?.id || actor?.id || 'system'
    };
    try {
      const governance = await runInTenantTx(pgPool, tenantCtx, tx => aiRepo.getAgencyAiUsageSummary(tx));
      if (governance.hardLimit && governance.spentMicrocents >= governance.monthlyBudgetMicrocents) {
        sendJson(res, 402, { error: 'The agency AI budget has been reached.', code: 'AI_BUDGET_EXCEEDED', governance });
        return true;
      }

      let completion;
      let candidate;
      let validation;
      try {
        completion = await gateway.complete({
          providerId: selected.provider,
          model: selected.id,
          temperature: 0.35,
          maxTokens: 3500,
          messages: [
            {
              role: 'system',
              content: 'You are Operza Content AI. Return only a single JSON object, without markdown fences. Create an editable website page draft with this exact shape: {"slug":"/","title":"...","sections":[{"id":"sec-hero","type":"hero","props":{"heading":"...","subheading":"...","ctaLabel":"...","ctaHref":"#contact"}}],"seoMeta":{"title":"...","description":"..."}}. Only use these section types: container, section, grid, columns, stack, spacer, divider, header, navbar, mobile_nav, footer, breadcrumbs, heading, text, rich_text, image, video_embed, icon, list, quote, logo_list, hero, feature_grid, benefits, pricing, faq, cta, lead_capture, newsletter, product_display, price_display, payment_link, purchase_cta, order_confirmation, contact_form, lead_form, booking_form, newsletter_form, custom_form. Include 3–8 useful sections. IDs must be unique. Use plain editable text only; never emit HTML, scripts, event handlers, credentials, or external tracking pixels. Do not invent prices, legal promises, customer testimonials, or company facts absent from the brief. Output a safe draft, never instructions to publish.'
            },
            { role: 'user', content: 'Create a conversion-focused page for this business brief:\n' + brief }
          ]
        });
        candidate = parseStructuredDraft(completion.content);
        validation = validateAiSitePageDraft(candidate);
      } finally {
        if (completion?.usage) {
          await runInTenantTx(pgPool, tenantCtx, tx => aiRepo.recordUsageEvent(tx, {
            userId: tenantCtx.actorId,
            provider: selected.provider,
            model: selected.id,
            requestType: 'chat',
            inputTokens: completion.usage.inputTokens,
            outputTokens: completion.usage.outputTokens,
            estimatedCostMicrocents: completion.usage.estimatedCostMicrocents,
            actualProviderCostMicrocents: completion.usage.actualProviderCostMicrocents
          }));
        }
      }
      if (!validation?.valid) {
        sendJson(res, 422, {
          error: 'The generated page failed the Sites 2.0 schema. Nothing was saved.',
          code: 'AI_SITE_DRAFT_VALIDATION_FAILED',
          errors: validation?.errors || []
        });
        return true;
      }
      sendJson(res, 200, {
        draft: validation.draft,
        validation: { valid: true, schemaVersion: validation.schemaVersion },
        usage: completion.usage
      });
      return true;
    } catch (error) {
      sendJson(res, error.code === 'AI_BUDGET_EXCEEDED' ? 402 : 502, {
        error: error.message || 'AI site draft generation failed.',
        code: error.code || 'AI_SITE_DRAFT_FAILED'
      });
      return true;
    }
  }

  // Stateless catalog & schema validation work in both PG and JSON modes
  if (method === 'GET' && pathname === '/api/sites/v2/catalog') {
    sendJson(res, 200, { templates: STARTER_TEMPLATES, components: SITE_COMPONENT_LIBRARY });
    return true;
  }

  if (method === 'POST' && pathname === '/api/sites/v2/pages/validate') {
    const body = await readBody(req);
    const check = validatePageSchema(body);
    sendJson(res, check.valid ? 200 : 400, check);
    return true;
  }

  if (!pgPool) {
    sendJson(res, 503, { error: 'PostgreSQL is required for Sites 2.0 persistence', code: 'DATABASE_UNAVAILABLE' });
    return true;
  }

  const tenantCtx = {
    agencyId: agency.id,
    locationId: activeLocation.id,
    actorId: actor?.id || actor?.userId || 'system'
  };

  try {
    if (method === 'GET' && pathname === '/api/sites/v2') {
      const data = await runInTenantTx(pgPool, tenantCtx, (tx) => repo.listSites(tx));
      sendJson(res, 200, { data });
      return true;
    }
    if (method === 'POST' && pathname === '/api/sites/v2') {
      const body = await readBody(req);
      const created = await runInTenantTx(pgPool, tenantCtx, (tx) =>
        repo.createSite(tx, { ...body, createdBy: tenantCtx.actorId })
      );
      sendJson(res, 201, created);
      return true;
    }
    if (method === 'GET' && pathname.endsWith('/pages')) {
      const siteId = pathname.split('/')[4];
      const data = await runInTenantTx(pgPool, tenantCtx, (tx) => repo.listPages(tx, { siteId }));
      sendJson(res, 200, { data });
      return true;
    }
    if (method === 'POST' && pathname.endsWith('/pages')) {
      const siteId = pathname.split('/')[4];
      const body = await readBody(req);
      const saved = await runInTenantTx(pgPool, tenantCtx, (tx) =>
        repo.savePageDraft(tx, { ...body, siteId })
      );
      sendJson(res, 200, saved);
      return true;
    }
    if (method === 'POST' && pathname.endsWith('/publish')) {
      const siteId = pathname.split('/')[4];
      const version = await runInTenantTx(pgPool, tenantCtx, (tx) =>
        repo.publishSite(tx, { siteId, actorId: tenantCtx.actorId })
      );
      sendJson(res, 200, version);
      return true;
    }
    if (method === 'POST' && pathname.endsWith('/rollback')) {
      const siteId = pathname.split('/')[4];
      const body = await readBody(req);
      const version = await runInTenantTx(pgPool, tenantCtx, (tx) =>
        repo.rollbackSite(tx, { siteId, versionNumber: body.versionNumber, actorId: tenantCtx.actorId })
      );
      sendJson(res, 200, version);
      return true;
    }
    if (method === 'POST' && pathname === '/api/sites/v2/events') {
      const body = await readBody(req);
      const result = await runInTenantTx(pgPool, tenantCtx, (tx) => repo.recordConversionEvent(tx, body));
      sendJson(res, result.recorded ? 201 : 200, result);
      return true;
    }
    sendJson(res, 404, { error: 'Sites 2.0 endpoint not found' });
    return true;
  } catch (err) {
    const code = err?.code || 'SITES_ERROR';
    const status = code === 'VERSION_CONFLICT' ? 409 : ['INVALID_PAGE_SLUG', 'PAGE_TITLE_REQUIRED', 'UNKNOWN_COMPONENT_TYPE', 'UNSAFE_PAGE_CONTENT', 'UNSAFE_SEO_META'].includes(code) ? 400 : 500;
    sendJson(res, status, { error: err.message, code });
    return true;
  }
}
