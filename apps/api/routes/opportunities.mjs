/**
 * ============================================================================
 * Operza Opportunities Domain Router — TenantTx & OpportunitiesRepository Boundary
 * ============================================================================
 * Handles all opportunity aggregate endpoints: CRUD, search, pagination, sorting,
 * pipeline filtering, stage moves, and stage summary aggregations.
 *
 * For database-backed environments (pgPool present), PostgreSQL Row Level
 * Security via TenantTx is the sole authoritative persistence mechanism.
 * In-memory / JSON persistence is strictly isolated as a fallback for zero-config
 * local development and offline testing (!pgPool).
 */

import { randomUUID } from 'node:crypto';
import { createOpportunitiesRepository } from '../../../packages/db/lib/opportunities-repository.mjs';
import { createPipelinesRepository } from '../../../packages/db/lib/pipelines-repository.mjs';
import { createSalesCadencesRepository } from '../../../packages/db/lib/sales-cadences-repository.mjs';
import { stopSalesCadencesInMemory } from '../../../packages/platform-core/src/sales-cadences.mjs';
import { evaluateStageTransition } from '../../../packages/platform-core/src/pipeline-blueprints.mjs';
import { resolveActorPolicyContext } from '../../../packages/db/lib/agency-access-policies-repository.mjs';
import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';
import {
  bindActorToTenantContext,
  checkActorPermission,
  evaluateDataAccess,
  filterRecordsByAccessPolicy
} from '../../../packages/platform-core/src/security/route-authz.mjs';

const opportunitiesRepo = createOpportunitiesRepository();
const pipelinesRepo = createPipelinesRepository();
const salesCadencesRepo = createSalesCadencesRepository();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function preserveStageTransitionEvidence(existing, patch) {
  if (!isPlainObject(patch?.customValues)) return patch?.customValues;
  const customValues = {
    ...(isPlainObject(existing?.customValues) ? existing.customValues : {}),
    ...patch.customValues
  };
  // Transition evidence is server-owned, including during ordinary CRM edits.
  delete customValues._operzaStageTransitionEvidence;
  if (Array.isArray(existing?.customValues?._operzaStageTransitionEvidence)) {
    customValues._operzaStageTransitionEvidence = existing.customValues._operzaStageTransitionEvidence;
  }
  return customValues;
}

function mergeStageTransitionEvidence(existing, patch, gate, { actorId, fromStageId, toStageId }) {
  const customValues = {
    ...(isPlainObject(existing?.customValues) ? existing.customValues : {}),
    ...(isPlainObject(patch?.customValues) ? patch.customValues : {})
  };
  // This key is server-owned. A client cannot forge or replace transition evidence.
  delete customValues._operzaStageTransitionEvidence;
  const previous = Array.isArray(existing?.customValues?._operzaStageTransitionEvidence)
    ? existing.customValues._operzaStageTransitionEvidence
    : [];
  customValues._operzaStageTransitionEvidence = [
    ...previous.slice(-24),
    {
      fromStageId,
      toStageId,
      completedChecklistIds: gate.completedChecklist,
      requiredFields: gate.rules.requiredFields,
      actorId,
      completedAt: new Date().toISOString()
    }
  ];
  return customValues;
}

/**
 * Handles all opportunity-related HTTP requests.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {any} ctx
 * @returns {Promise<boolean>} - true if request was handled, false if unhandled
 */
export async function handleOpportunitiesRoutes(req, res, ctx) {
  const {
    method,
    pathname,
    url,
    readBody,
    sendJson,
    state,
    saveState,
    auditLog,
    broadcast,
    actor,
    agency,
    activeLocation,
    pgPool,
    triggerWorkflowExecution,
    dispatchZapierEvent
  } = ctx;

  const isOpportunityRoute = pathname.startsWith('/api/crm/opportunities') || pathname.startsWith('/api/opportunities');
  if (!isOpportunityRoute) {
    return false;
  }

  const queryUrl = url || new URL(req.url, `http://${req.headers?.host || 'localhost'}`);
  const tenantCtx = (agency && activeLocation) ? {
    agencyId: agency.id,
    locationId: activeLocation.id,
    actorId: actor?.user?.id || actor?.keyId || 'system'
  } : null;
  const policyActor = bindActorToTenantContext(actor, {
    agencyId: tenantCtx?.agencyId,
    locationId: tenantCtx?.locationId
  });

  function requireTenantContext() {
    if (!tenantCtx || !tenantCtx.agencyId || !tenantCtx.locationId) {
      sendJson(res, 400, { error: 'Active agency and location context required', code: 'TENANT_CONTEXT_REQUIRED' });
      return false;
    }
    return true;
  }

  function requirePerm(perm, alts = []) {
    if (!checkActorPermission(actor, perm, alts)) {
      sendJson(res, 403, { error: `Forbidden: missing permission '${perm}'`, code: 'FORBIDDEN' });
      return false;
    }
    return true;
  }

  let _cachedPolicyCtx = null;
  async function getPolicyContext() {
    if (_cachedPolicyCtx) return _cachedPolicyCtx;
    _cachedPolicyCtx = await resolveActorPolicyContext({
      pgPool,
      runInTenantTx,
      state,
      agencyId: agency?.id,
      locationId: activeLocation?.id,
      actorId: tenantCtx?.actorId,
      module: 'crm'
    });
    return _cachedPolicyCtx;
  }

  async function findConfiguredPipeline(pipelineId) {
    if (!pipelineId) return { pipeline: null, lookupRequired: false };
    if (pgPool) {
      // PostgreSQL pipeline IDs are UUIDs. Legacy local/demo pipelines use labels
      // such as "default" and deliberately retain their pre-Blueprint behaviour.
      if (!UUID_PATTERN.test(String(pipelineId))) return { pipeline: null, lookupRequired: String(pipelineId) !== 'default' };
      const pipeline = await runInTenantTx(pgPool, tenantCtx, tx => pipelinesRepo.getPipelineById(tx, String(pipelineId)));
      return { pipeline, lookupRequired: true };
    }
    const pipeline = (state.records?.pipelines || []).find(
      item => item.id === pipelineId
        && item.agencyId === agency?.id
        && (!item.locationId || item.locationId === activeLocation?.id)
    ) || null;
    return { pipeline, lookupRequired: Boolean(pipeline) || String(pipelineId) !== 'default' };
  }

  async function checkOppAccess(perm, resource) {
    const policyCtx = await getPolicyContext();
    return evaluateDataAccess({
      actor: policyActor,
      permission: perm,
      module: 'crm',
      resource,
      policies: policyCtx.policies,
      teamIds: policyCtx.teamIds,
      locationId: activeLocation?.id
    });
  }

  // Parse path to check if an ID or sub-resource is specified
  // e.g. /api/crm/opportunities/:id or /api/opportunities/:id
  const basePath = pathname.startsWith('/api/crm/opportunities') ? '/api/crm/opportunities' : '/api/opportunities';
  const subPath = pathname.slice(basePath.length); // e.g. "", "/", "/pipeline-summary", "/:id"
  const cleanSubPath = subPath.startsWith('/') ? subPath.slice(1) : subPath;
  const pathParts = cleanSubPath.split('/').filter(Boolean);
  const recordId = pathParts.length > 0 && pathParts[0] !== 'pipeline-summary' ? pathParts[0] : null;
  const isSummaryRoute = cleanSubPath === 'pipeline-summary';

  // ─────────────────────────────────────────────────────────────────────────
  // 1. Pipeline Summary: GET /api/crm/opportunities/pipeline-summary
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'GET' && isSummaryRoute) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('opportunities:read', ['contacts:read'])) return true;
    const pipelineId = queryUrl.searchParams.get('pipelineId') || queryUrl.searchParams.get('pipeline') || null;

    if (pgPool) {
      try {
        const listRes = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
          return opportunitiesRepo.list(tx, { pipelineId, limit: 1000 });
        });
        const policyCtx = await getPolicyContext();
        const scoped = filterRecordsByAccessPolicy({
          actor: policyActor, permission: 'opportunities:read', module: 'crm', records: listRes.opportunities, policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation?.id
        });
        const groups = {};
        for (const opp of scoped) {
          const stage = opp.stageId || opp.stage || 'lead';
          const status = opp.status || 'open';
          const key = `${stage}::${status}`;
          if (!groups[key]) groups[key] = { stageId: stage, status, count: 0, totalValue: 0 };
          groups[key].count += 1;
          groups[key].totalValue += Number(opp.value || 0);
        }
        sendJson(res, 200, { summary: Object.values(groups) });
      } catch (err) {
        console.error('[OPPORTUNITIES-ROUTER] Error fetching pipeline summary:', err);
        sendJson(res, 500, { error: 'Failed to fetch pipeline summary', code: 'INTERNAL_ERROR' });
      }
      return true;
    }

    // In-memory zero-config fallback
    const policyCtx = await getPolicyContext();
    state.records.opportunities = state.records.opportunities || [];
    const filtered = filterRecordsByAccessPolicy({
      actor: policyActor,
      permission: 'opportunities:read',
      module: 'crm',
      records: state.records.opportunities.filter(
        o => o.agencyId === agency.id && o.locationId === activeLocation.id && (!pipelineId || o.pipelineId === pipelineId || o.pipeline === pipelineId)
      ),
      policies: policyCtx.policies,
      teamIds: policyCtx.teamIds,
      locationId: activeLocation?.id
    });

    const groups = {};
    for (const opp of filtered) {
      const stage = opp.stageId || opp.stage || 'lead';
      const status = opp.status || 'open';
      const key = `${stage}::${status}`;
      if (!groups[key]) {
        groups[key] = { stageId: stage, status, count: 0, totalValue: 0 };
      }
      groups[key].count += 1;
      groups[key].totalValue += Number(opp.value || 0);
    }

    sendJson(res, 200, { summary: Object.values(groups) });
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 2. List Opportunities: GET /api/crm/opportunities
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'GET' && !recordId) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('opportunities:read', ['contacts:read'])) return true;

    const page = Math.max(1, Number(queryUrl.searchParams.get('page')) || 1);
    const limit = Math.min(200, Math.max(1, Number(queryUrl.searchParams.get('limit')) || 25));
    const search = queryUrl.searchParams.get('search') || queryUrl.searchParams.get('q');
    const pipelineId = queryUrl.searchParams.get('pipelineId') || queryUrl.searchParams.get('pipeline');
    const stageId = queryUrl.searchParams.get('stageId') || queryUrl.searchParams.get('stage');
    const status = queryUrl.searchParams.get('status');
    const contactId = queryUrl.searchParams.get('contactId');
    const sortBy = queryUrl.searchParams.get('sort') || queryUrl.searchParams.get('sortBy') || 'createdAt';
    const sortOrder = queryUrl.searchParams.get('order') || queryUrl.searchParams.get('sortOrder') || 'desc';

    if (pgPool) {
      try {
        const result = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
          return opportunitiesRepo.list(tx, {
            page: 1,
            limit: 1000,
            search,
            pipelineId,
            stageId,
            status,
            contactId,
            sortBy,
            sortOrder
          });
        });

        const policyCtx = await getPolicyContext();
        const scopedOpps = filterRecordsByAccessPolicy({
          actor: policyActor, permission: 'opportunities:read', module: 'crm', records: result.opportunities, policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation?.id
        });
        const total = scopedOpps.length;
        const startIdx = (page - 1) * limit;
        const pageData = scopedOpps.slice(startIdx, startIdx + limit);
        const totalPages = Math.ceil(total / limit);
        sendJson(res, 200, {
          data: pageData,
          pagination: {
            page,
            limit,
            total,
            totalPages,
            hasMore: page < totalPages
          }
        });
      } catch (err) {
        console.error('[OPPORTUNITIES-ROUTER] Error listing opportunities:', err);
        sendJson(res, 500, { error: 'Failed to list opportunities', code: 'INTERNAL_ERROR' });
      }
      return true;
    }

    // In-memory zero-config fallback
    const policyCtx = await getPolicyContext();
    state.records.opportunities = state.records.opportunities || [];
    let list = filterRecordsByAccessPolicy({
      actor: policyActor,
      permission: 'opportunities:read',
      module: 'crm',
      records: state.records.opportunities.filter(
        r => r.agencyId === agency.id && (!r.locationId || !activeLocation || r.locationId === activeLocation.id)
      ),
      policies: policyCtx.policies,
      teamIds: policyCtx.teamIds,
      locationId: activeLocation?.id
    });

    if (search) {
      const q = search.toLowerCase();
      list = list.filter(r => (r.name && r.name.toLowerCase().includes(q)) || (r.source && r.source.toLowerCase().includes(q)));
    }
    if (pipelineId) {
      list = list.filter(r => (r.pipelineId && r.pipelineId.toLowerCase() === pipelineId.toLowerCase()) || (r.pipeline && r.pipeline.toLowerCase() === pipelineId.toLowerCase()));
    }
    if (stageId) {
      list = list.filter(r => (r.stageId && r.stageId.toLowerCase() === stageId.toLowerCase()) || (r.stage && r.stage.toLowerCase() === stageId.toLowerCase()));
    }
    if (status) {
      list = list.filter(r => r.status && r.status.toLowerCase() === status.toLowerCase());
    }
    if (contactId) {
      list = list.filter(r => r.contactId === contactId);
    }

    list.sort((a, b) => {
      const aVal = a[sortBy] ?? '';
      const bVal = b[sortBy] ?? '';
      if (typeof aVal === 'number' && typeof bVal === 'number') {
        return sortOrder.toLowerCase() === 'asc' ? aVal - bVal : bVal - aVal;
      }
      const cmp = String(aVal).localeCompare(String(bVal));
      return sortOrder.toLowerCase() === 'asc' ? cmp : -cmp;
    });

    const total = list.length;
    const startIdx = (page - 1) * limit;
    const pageData = list.slice(startIdx, startIdx + limit);
    const totalPages = Math.ceil(total / limit);

    sendJson(res, 200, {
      data: pageData,
      pagination: { page, limit, total, totalPages, hasMore: page < totalPages }
    });
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 3. Get Opportunity by ID: GET /api/crm/opportunities/:id
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'GET' && recordId) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('opportunities:read', ['contacts:read'])) return true;

    if (pgPool) {
      try {
        const opp = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
          return opportunitiesRepo.getById(tx, recordId);
        });
        if (!opp) {
          sendJson(res, 404, { error: 'Opportunity not found' });
          return true;
        }
        const access = await checkOppAccess('opportunities:read', opp);
        if (!access.allowed) {
          sendJson(res, 403, { error: 'Access denied to this opportunity', code: access.reasonCode });
          return true;
        }
        sendJson(res, 200, opp);
      } catch (err) {
        console.error('[OPPORTUNITIES-ROUTER] Error getting opportunity:', err);
        sendJson(res, 500, { error: 'Failed to retrieve opportunity', code: 'INTERNAL_ERROR' });
      }
      return true;
    }

    // In-memory zero-config fallback
    state.records.opportunities = state.records.opportunities || [];
    const opp = state.records.opportunities.find(
      r => r.id === recordId && r.agencyId === agency.id && (!r.locationId || !activeLocation || r.locationId === activeLocation.id)
    );
    if (!opp) {
      sendJson(res, 404, { error: 'Opportunity not found' });
      return true;
    }
    const access = await checkOppAccess('opportunities:read', opp);
    if (!access.allowed) {
      sendJson(res, 403, { error: 'Access denied to this opportunity', code: access.reasonCode });
      return true;
    }
    sendJson(res, 200, opp);
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 4. Create Opportunity: POST /api/crm/opportunities
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'POST' && !recordId) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('opportunities:write', ['opportunities:manage'])) return true;
    const body = await readBody(req);
    if (body?.customValues !== undefined && !isPlainObject(body.customValues)) {
      sendJson(res, 400, { error: 'customValues must be a plain object', code: 'INVALID_CUSTOM_VALUES' });
      return true;
    }

    // Defense-in-depth: strip forbidden client tenant & owner ID injection
    const actorUserId = actor?.user?.id || actor?.keyId || 'system';
    delete body.agencyId;
    delete body.locationId;
    delete body.agency_id;
    delete body.location_id;
    delete body.createdBy;
    delete body.id;
    const policyCtx = await getPolicyContext();
    const scopeCheck = evaluateDataAccess({ actor: policyActor, permission: 'opportunities:write', module: 'crm', policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation?.id });
    if (scopeCheck.effectiveScope !== 'agency') {
      delete body.ownerUserId;
      delete body.ownerId;
      delete body.owner_id;
    }
    if (body.contactId) {
      if (pgPool) {
        const contactRes = await runInTenantTx(pgPool, tenantCtx, tx =>
          tx.query(`SELECT id, agency_id, location_id, body FROM location_records WHERE agency_id = $1 AND location_id = $2 AND id = $3 AND collection = 'contacts'`, [agency.id, activeLocation.id, body.contactId])
        );
        const row = contactRes.rows?.[0];
        if (row) {
          const parsedBody = typeof row.body === 'string' ? JSON.parse(row.body) : (row.body || {});
          const parentAccess = await checkOppAccess('contacts:read', { ...parsedBody, id: row.id, agencyId: row.agency_id, locationId: row.location_id });
          if (!parentAccess.allowed) {
            sendJson(res, 403, { error: 'Access denied to referenced contact', code: parentAccess.reasonCode });
            return true;
          }
        }
      } else {
        const parentContact = (state.records?.contacts || []).find(c => c.id === body.contactId && c.agencyId === agency.id);
        if (parentContact) {
          const parentAccess = await checkOppAccess('contacts:read', parentContact);
          if (!parentAccess.allowed) {
            sendJson(res, 403, { error: 'Access denied to referenced contact', code: parentAccess.reasonCode });
            return true;
          }
        }
      }
    }

    if (!body.name || typeof body.name !== 'string' || !body.name.trim()) {
      sendJson(res, 400, { error: 'Opportunity name is required' });
      return true;
    }

    // Support stage and stageId synonyms
    if (body.stage && !body.stageId) {
      body.stageId = body.stage;
    }
    if (body.pipeline && !body.pipelineId) {
      body.pipelineId = body.pipeline;
    }

    // A caller must not bypass Blueprint requirements by creating a deal
    // directly in a later configured stage instead of progressing through it.
    if (isPlainObject(body.customValues)) {
      body.customValues = preserveStageTransitionEvidence(null, body);
    }
    const initialPipelineId = body.pipelineId || body.pipeline;
    let initialStageId = body.stageId || body.stage;
    if (initialPipelineId) {
      const { pipeline, lookupRequired } = await findConfiguredPipeline(initialPipelineId);
      if (lookupRequired && !pipeline) {
        sendJson(res, 404, { error: 'Destination pipeline not found in this location', code: 'PIPELINE_NOT_FOUND' });
        return true;
      }
      if (String(pipeline?.status || '').toLowerCase() === 'archived') {
        sendJson(res, 409, { error: 'An archived pipeline cannot receive opportunities', code: 'PIPELINE_ARCHIVED' });
        return true;
      }
      if (pipeline) {
        if (!initialStageId) {
          const firstStage = (pipeline.stages || [])[0];
          initialStageId = firstStage
            ? (typeof firstStage === 'string' ? firstStage : (firstStage.id || firstStage.name))
            : null;
        }
        const targetStage = (pipeline.stages || []).find(stage =>
          String(typeof stage === 'string' ? stage : (stage.id || stage.name)) === String(initialStageId)
        );
        if (!targetStage) {
          sendJson(res, 422, { error: 'Destination stage does not belong to this pipeline', code: 'PIPELINE_STAGE_NOT_FOUND' });
          return true;
        }
        if (typeof targetStage === 'object' && String(targetStage.status || '').toLowerCase() === 'archived') {
          sendJson(res, 409, { error: 'An archived pipeline stage cannot receive opportunities', code: 'PIPELINE_STAGE_ARCHIVED' });
          return true;
        }
        const canonicalStageId = typeof targetStage === 'string' ? targetStage : (targetStage.id || targetStage.name);
        const canonicalStageName = typeof targetStage === 'string' ? targetStage : targetStage.name;
        body.stageId = canonicalStageId;
        body.stage = canonicalStageName;
        const gate = evaluateStageTransition({
          opportunity: { ...body, customValues: isPlainObject(body.customValues) ? body.customValues : {} },
          transitionRules: typeof targetStage === 'string' ? {} : targetStage.transitionRules,
          completedChecklist: body.completedChecklist
        });
        if (!gate.allowed) {
          sendJson(res, 409, {
            error: 'Complete the required fields and checklist before creating an opportunity in this stage.',
            code: 'PIPELINE_STAGE_REQUIREMENTS_NOT_MET',
            details: {
              pipelineId: initialPipelineId,
              stageId: canonicalStageId,
              stageName: canonicalStageName,
              missingFields: gate.missingFields,
              missingChecklist: gate.missingChecklist,
              requiredFields: gate.rules.requiredFields
            }
          });
          return true;
        }
        body.customValues = mergeStageTransitionEvidence({}, body, gate, {
          actorId: tenantCtx.actorId,
          fromStageId: null,
          toStageId: canonicalStageId
        });
      }
    }
    delete body.completedChecklist;

    if (pgPool) {
      try {
        const created = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
          return opportunitiesRepo.create(tx, body);
        });

        // Trigger workflow execution if configured
        if (typeof triggerWorkflowExecution === 'function') {
          triggerWorkflowExecution({
            agencyId: agency.id,
            locationId: activeLocation.id,
            triggerType: 'opportunity_created',
            triggerContext: { opportunity: created }
          }).catch(console.error);
        }

        // Dispatch Zapier REST hook event
        if (typeof dispatchZapierEvent === 'function') {
          dispatchZapierEvent({
            agencyId: agency.id,
            locationId: activeLocation.id,
            event: 'opportunity.created',
            data: created
          }).catch(console.error);
        }

        if (typeof auditLog === 'function') auditLog('crm.opportunities.created', actor, { id: created.id });
        if (typeof broadcast === 'function') broadcast('crm.opportunities.created', created);

        sendJson(res, 201, created);
      } catch (err) {
        console.error('[OPPORTUNITIES-ROUTER] Error creating opportunity:', err);
        sendJson(res, 500, { error: err.message || 'Failed to create opportunity', code: 'INTERNAL_ERROR' });
      }
      return true;
    }

    // In-memory zero-config fallback
    const assignedId = (body.id && typeof body.id === 'string' && body.id.trim()) ? body.id.trim() : randomUUID();
    const now = new Date().toISOString();
      const newRecord = {
      ...body,
      id: assignedId,
      agencyId: agency.id,
      locationId: activeLocation.id,
      ownerUserId: body.ownerUserId || actorUserId,
      createdBy: actorUserId,
      name: body.name.trim(),
      value: Number(body.value) || 0,
      status: body.status || 'open',
      stage: body.stage || body.stageId || 'lead',
      stageId: body.stageId || body.stage || 'lead',
      pipeline: body.pipeline || body.pipelineId || 'default',
      pipelineId: body.pipelineId || body.pipeline || 'default',
      contactId: body.contactId || null,
      createdAt: now,
      updatedAt: now
    };

    state.records.opportunities = state.records.opportunities || [];
    state.records.opportunities.push(newRecord);
    if (typeof saveState === 'function') await saveState();

    if (typeof triggerWorkflowExecution === 'function') {
      triggerWorkflowExecution({
        agencyId: agency.id,
        locationId: activeLocation.id,
        triggerType: 'opportunity_created',
        triggerContext: { opportunity: newRecord }
      }).catch(console.error);
    }

    if (typeof dispatchZapierEvent === 'function') {
      dispatchZapierEvent({
        agencyId: agency.id,
        locationId: activeLocation.id,
        event: 'opportunity.created',
        data: newRecord
      }).catch(console.error);
    }

    if (typeof auditLog === 'function') auditLog('crm.opportunities.created', actor, { id: newRecord.id });
    if (typeof broadcast === 'function') broadcast('crm.opportunities.created', newRecord);

    sendJson(res, 201, newRecord);
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 5. Update Opportunity: PUT /api/crm/opportunities/:id
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'PUT' && recordId) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('opportunities:write', ['opportunities:manage'])) return true;
    const body = await readBody(req);
    if (body?.customValues !== undefined && !isPlainObject(body.customValues)) {
      sendJson(res, 400, { error: 'customValues must be a plain object', code: 'INVALID_CUSTOM_VALUES' });
      return true;
    }

    // Strip forbidden tenant injection and ID mutation
    delete body.id;
    delete body.agencyId;
    delete body.locationId;
    delete body.agency_id;
    delete body.location_id;
    delete body.createdBy;
    const policyCtx = await getPolicyContext();
    const putScope = evaluateDataAccess({ actor: policyActor, permission: 'opportunities:write', module: 'crm', policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation?.id });
    if (putScope.effectiveScope !== 'agency') {
      delete body.ownerUserId;
      delete body.ownerId;
      delete body.owner_id;
    }

    if (body.stage && !body.stageId) {
      body.stageId = body.stage;
    }
    if (body.pipeline && !body.pipelineId) {
      body.pipelineId = body.pipeline;
    }

    if (pgPool) {
      try {
        let previousStage = null;
        const existing = await runInTenantTx(pgPool, tenantCtx, async (tx) => opportunitiesRepo.getById(tx, recordId));
        if (!existing) {
          sendJson(res, 404, { error: 'Opportunity not found' });
          return true;
        }
        const access = await checkOppAccess('opportunities:write', existing);
        if (!access.allowed) {
          sendJson(res, 403, { error: 'Access denied to update this opportunity', code: access.reasonCode });
          return true;
        }
        previousStage = existing.stageId;
        if (isPlainObject(body.customValues)) {
          body.customValues = preserveStageTransitionEvidence(existing, body);
        }
        const targetPipelineId = body.pipelineId || existing.pipelineId;
        const targetStageId = body.stageId || existing.stageId;
        const stageChanged = Boolean(targetStageId && (
          targetStageId !== existing.stageId || targetPipelineId !== existing.pipelineId
        ));

        if (stageChanged) {
          const { pipeline, lookupRequired } = await findConfiguredPipeline(targetPipelineId);
          if (lookupRequired && !pipeline) {
            sendJson(res, 404, { error: 'Destination pipeline not found in this location', code: 'PIPELINE_NOT_FOUND' });
            return true;
          }
          if (String(pipeline?.status || '').toLowerCase() === 'archived') {
            sendJson(res, 409, { error: 'An archived pipeline cannot receive opportunities', code: 'PIPELINE_ARCHIVED' });
            return true;
          }
          if (pipeline) {
            const targetStage = (pipeline.stages || []).find(stage =>
              String(typeof stage === 'string' ? stage : (stage.id || stage.name)) === String(targetStageId)
            );
            if (!targetStage) {
              sendJson(res, 422, { error: 'Destination stage does not belong to this pipeline', code: 'PIPELINE_STAGE_NOT_FOUND' });
              return true;
            }
            if (typeof targetStage === 'object' && String(targetStage.status || '').toLowerCase() === 'archived') {
              sendJson(res, 409, { error: 'An archived pipeline stage cannot receive opportunities', code: 'PIPELINE_STAGE_ARCHIVED' });
              return true;
            }
            const canonicalStageId = typeof targetStage === 'string' ? targetStage : (targetStage.id || targetStage.name);
            body.stageId = canonicalStageId;
            body.stage = typeof targetStage === 'string' ? targetStage : targetStage.name;

            const proposedCustomValues = {
              ...(isPlainObject(existing.customValues) ? existing.customValues : {}),
              ...(isPlainObject(body.customValues) ? body.customValues : {})
            };
            const proposedOpportunity = { ...existing, ...body, customValues: proposedCustomValues };
            const gate = evaluateStageTransition({
              opportunity: proposedOpportunity,
              transitionRules: typeof targetStage === 'string' ? {} : targetStage.transitionRules,
              completedChecklist: body.completedChecklist
            });
            if (!gate.allowed) {
              sendJson(res, 409, {
                error: 'Complete the required fields and checklist before moving this opportunity.',
                code: 'PIPELINE_STAGE_REQUIREMENTS_NOT_MET',
                details: {
                  pipelineId: targetPipelineId,
                  stageId: targetStageId,
                  stageName: typeof targetStage === 'string' ? targetStage : targetStage.name,
                  missingFields: gate.missingFields,
                  missingChecklist: gate.missingChecklist,
                  requiredFields: gate.rules.requiredFields
                }
              });
              return true;
            }

            body.customValues = mergeStageTransitionEvidence(existing, body, gate, {
              actorId: tenantCtx.actorId,
              fromStageId: existing.stageId,
              toStageId: canonicalStageId
            });
          }
        }
        delete body.completedChecklist;

        const updated = await runInTenantTx(pgPool, tenantCtx, async (tx) => opportunitiesRepo.update(tx, recordId, body));

        if (!updated) {
          sendJson(res, 404, { error: 'Opportunity not found' });
          return true;
        }
        const wasOpen = !['won', 'lost', 'closed'].includes(String(existing.status || '').toLowerCase());
        const isNowClosed = ['won', 'lost', 'closed'].includes(String(updated.status || '').toLowerCase());
        if (wasOpen && isNowClosed && updated.contactId) {
          await runInTenantTx(pgPool, tenantCtx, tx =>
            salesCadencesRepo.stopActiveForContact(tx, updated.contactId, 'deal_closed', actor?.user?.id || 'system')
          );
        }

        // Trigger workflow execution if stage changed
        const newStage = updated.stageId;
        if (newStage && previousStage && newStage !== previousStage) {
          if (typeof triggerWorkflowExecution === 'function') {
            triggerWorkflowExecution({
              agencyId: agency.id,
              locationId: activeLocation.id,
              triggerType: 'opportunity_stage',
              triggerContext: { opportunity: updated, stage: newStage, previousStage }
            }).catch(console.error);
          }

          if (typeof dispatchZapierEvent === 'function') {
            dispatchZapierEvent({
              agencyId: agency.id,
              locationId: activeLocation.id,
              event: 'opportunity.stage_changed',
              data: updated
            }).catch(console.error);
          }
        }

        if (typeof auditLog === 'function') auditLog('crm.opportunities.updated', actor, { id: recordId });
        if (typeof broadcast === 'function') broadcast('crm.opportunities.updated', { id: recordId, ...updated });

        sendJson(res, 200, updated);
      } catch (err) {
        console.error('[OPPORTUNITIES-ROUTER] Error updating opportunity:', err);
        sendJson(res, 500, { error: err.message || 'Failed to update opportunity', code: 'INTERNAL_ERROR' });
      }
      return true;
    }

    // In-memory zero-config fallback
    state.records.opportunities = state.records.opportunities || [];
    const index = state.records.opportunities.findIndex(
      r => r.id === recordId && r.agencyId === agency.id && (!r.locationId || !activeLocation || r.locationId === activeLocation.id)
    );
    if (index === -1) {
      sendJson(res, 404, { error: 'Opportunity not found' });
      return true;
    }
    const access = await checkOppAccess('opportunities:write', state.records.opportunities[index]);
    if (!access.allowed) {
      sendJson(res, 403, { error: 'Access denied to update this opportunity', code: access.reasonCode });
      return true;
    }

    const previousRecord = { ...state.records.opportunities[index] };
    if (isPlainObject(body.customValues)) {
      body.customValues = preserveStageTransitionEvidence(previousRecord, body);
    }
    const targetPipelineId = body.pipelineId || previousRecord.pipelineId || previousRecord.pipeline;
    const targetStageId = body.stageId || body.stage || previousRecord.stageId || previousRecord.stage;
    const stageChanged = Boolean(targetStageId && (
      targetStageId !== (previousRecord.stageId || previousRecord.stage)
      || targetPipelineId !== (previousRecord.pipelineId || previousRecord.pipeline)
    ));

    if (stageChanged) {
      const { pipeline, lookupRequired } = await findConfiguredPipeline(targetPipelineId);
      if (String(pipeline?.status || '').toLowerCase() === 'archived') {
        sendJson(res, 409, { error: 'An archived pipeline cannot receive opportunities', code: 'PIPELINE_ARCHIVED' });
        return true;
      }
      if (pipeline) {
        const targetStage = (pipeline.stages || []).find(stage =>
          String(typeof stage === 'string' ? stage : (stage.id || stage.name)) === String(targetStageId)
        );
        if (!targetStage) {
          sendJson(res, 422, { error: 'Destination stage does not belong to this pipeline', code: 'PIPELINE_STAGE_NOT_FOUND' });
          return true;
        }
        if (typeof targetStage === 'object' && String(targetStage.status || '').toLowerCase() === 'archived') {
          sendJson(res, 409, { error: 'An archived pipeline stage cannot receive opportunities', code: 'PIPELINE_STAGE_ARCHIVED' });
          return true;
        }
        const canonicalStageId = typeof targetStage === 'string' ? targetStage : (targetStage.id || targetStage.name);
        body.stageId = canonicalStageId;
        body.stage = typeof targetStage === 'string' ? targetStage : targetStage.name;
        const proposedCustomValues = {
          ...(isPlainObject(previousRecord.customValues) ? previousRecord.customValues : {}),
          ...(isPlainObject(body.customValues) ? body.customValues : {})
        };
        const gate = evaluateStageTransition({
          opportunity: { ...previousRecord, ...body, customValues: proposedCustomValues },
          transitionRules: typeof targetStage === 'string' ? {} : targetStage.transitionRules,
          completedChecklist: body.completedChecklist
        });
        if (!gate.allowed) {
          sendJson(res, 409, {
            error: 'Complete the required fields and checklist before moving this opportunity.',
            code: 'PIPELINE_STAGE_REQUIREMENTS_NOT_MET',
            details: {
              pipelineId: targetPipelineId,
              stageId: targetStageId,
              stageName: typeof targetStage === 'string' ? targetStage : targetStage.name,
              missingFields: gate.missingFields,
              missingChecklist: gate.missingChecklist,
              requiredFields: gate.rules.requiredFields
            }
          });
          return true;
        }
        body.customValues = mergeStageTransitionEvidence(previousRecord, body, gate, {
          actorId: tenantCtx.actorId,
          fromStageId: previousRecord.stageId || previousRecord.stage,
          toStageId: canonicalStageId
        });
      } else if (lookupRequired) {
        sendJson(res, 404, { error: 'Destination pipeline not found in this location', code: 'PIPELINE_NOT_FOUND' });
        return true;
      }
    }
    delete body.completedChecklist;

    const updated = {
      ...state.records.opportunities[index],
      ...body,
      id: recordId,
      agencyId: agency.id,
      locationId: activeLocation.id,
      updatedAt: new Date().toISOString()
    };

    state.records.opportunities[index] = updated;
    if (typeof saveState === 'function') await saveState();
    const wasOpen = !['won', 'lost', 'closed'].includes(String(previousRecord.status || '').toLowerCase());
    const isNowClosed = ['won', 'lost', 'closed'].includes(String(updated.status || '').toLowerCase());
    if (wasOpen && isNowClosed && updated.contactId) {
      stopSalesCadencesInMemory(state, {
        agencyId: agency.id, locationId: activeLocation.id,
        contactId: updated.contactId, eventType: 'deal_closed', actorId: tenantCtx.actorId
      });
      if (typeof saveState === 'function') await saveState();
    }

    const previousStage = previousRecord.stage || previousRecord.stageId;
    const newStage = updated.stage || updated.stageId;
    if (newStage && previousStage && newStage !== previousStage) {
      if (typeof triggerWorkflowExecution === 'function') {
        triggerWorkflowExecution({
          agencyId: agency.id,
          locationId: activeLocation.id,
          triggerType: 'opportunity_stage',
          triggerContext: { opportunity: updated, stage: newStage, previousStage }
        }).catch(console.error);
      }

      if (typeof dispatchZapierEvent === 'function') {
        dispatchZapierEvent({
          agencyId: agency.id,
          locationId: activeLocation.id,
          event: 'opportunity.stage_changed',
          data: updated
        }).catch(console.error);
      }
    }

    if (typeof auditLog === 'function') auditLog('crm.opportunities.updated', actor, { id: recordId });
    if (typeof broadcast === 'function') broadcast('crm.opportunities.updated', { id: recordId, ...updated });

    sendJson(res, 200, updated);
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 6. Delete Opportunity: DELETE /api/crm/opportunities/:id
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'DELETE' && recordId) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('opportunities:write', ['opportunities:manage'])) return true;

    if (pgPool) {
      try {
        const existing = await runInTenantTx(pgPool, tenantCtx, async (tx) => opportunitiesRepo.getById(tx, recordId));
        if (!existing) {
          sendJson(res, 404, { error: 'Opportunity not found' });
          return true;
        }
        const access = await checkOppAccess('opportunities:write', existing);
        if (!access.allowed) {
          sendJson(res, 403, { error: 'Access denied to delete this opportunity', code: access.reasonCode });
          return true;
        }
        const deleted = await runInTenantTx(pgPool, tenantCtx, async (tx) => opportunitiesRepo.delete(tx, recordId));

        if (!deleted) {
          sendJson(res, 404, { error: 'Opportunity not found' });
          return true;
        }

        if (typeof auditLog === 'function') auditLog('crm.opportunities.deleted', actor, { id: recordId });
        if (typeof broadcast === 'function') broadcast('crm.opportunities.deleted', { id: recordId });

        sendJson(res, 200, { success: true });
      } catch (err) {
        console.error('[OPPORTUNITIES-ROUTER] Error deleting opportunity:', err);
        sendJson(res, 500, { error: 'Failed to delete opportunity', code: 'INTERNAL_ERROR' });
      }
      return true;
    }

    // In-memory zero-config fallback
    state.records.opportunities = state.records.opportunities || [];
    const index = state.records.opportunities.findIndex(
      r => r.id === recordId && r.agencyId === agency.id && (!r.locationId || !activeLocation || r.locationId === activeLocation.id)
    );
    if (index === -1) {
      sendJson(res, 404, { error: 'Opportunity not found' });
      return true;
    }
    const access = await checkOppAccess('opportunities:write', state.records.opportunities[index]);
    if (!access.allowed) {
      sendJson(res, 403, { error: 'Access denied to update this opportunity', code: access.reasonCode });
      return true;
    }

    state.records.opportunities.splice(index, 1);
    if (typeof saveState === 'function') await saveState();

    if (typeof auditLog === 'function') auditLog('crm.opportunities.deleted', actor, { id: recordId });
    if (typeof broadcast === 'function') broadcast('crm.opportunities.deleted', { id: recordId });

    sendJson(res, 200, { success: true });
    return true;
  }

  return false;
}
