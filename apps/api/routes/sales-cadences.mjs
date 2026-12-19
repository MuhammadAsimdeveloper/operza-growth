import { randomUUID } from 'node:crypto';
import { checkActorPermission } from '../../../packages/platform-core/src/security/route-authz.mjs';
import {
  normalizeSalesCadence,
  buildCadenceTaskPlan
} from '../../../packages/platform-core/src/sales-cadences.mjs';
import { createSalesCadencesRepository } from '../../../packages/db/lib/sales-cadences-repository.mjs';
import { createContactsRepository } from '../../../packages/db/lib/contacts-repository.mjs';
import { createOpportunitiesRepository } from '../../../packages/db/lib/opportunities-repository.mjs';
import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';

const cadencesRepo = createSalesCadencesRepository();
const contactsRepo = createContactsRepository();
const opportunitiesRepo = createOpportunitiesRepository();

function pushCadenceEvent(state, input) {
  state.records.salesCadenceEvents = state.records.salesCadenceEvents || [];
  const event = {
    id: randomUUID(),
    agencyId: input.agencyId,
    locationId: input.locationId,
    cadenceId: input.cadenceId,
    enrollmentId: input.enrollmentId,
    contactId: input.contactId,
    opportunityId: input.opportunityId || null,
    type: input.type,
    actorId: input.actorId || null,
    details: input.details || {},
    date: new Date().toISOString()
  };
  state.records.salesCadenceEvents.push(event);
  return event;
}

function tenantRecord(rows, id, agencyId, locationId) {
  return (rows || []).find(row =>
    row.id === id && row.agencyId === agencyId && row.locationId === locationId
  ) || null;
}

function requireTenant(ctx, sendJson, res) {
  if (!ctx.agency?.id || !ctx.activeLocation?.id) {
    sendJson(res, 400, { error: 'Active agency and location context required', code: 'TENANT_CONTEXT_REQUIRED' });
    return false;
  }
  return true;
}

function requireScope(actor, scope, res, sendJson) {
  if (!checkActorPermission(actor, scope)) {
    sendJson(res, 403, { error: `Forbidden: missing permission '${scope}'`, code: 'FORBIDDEN' });
    return false;
  }
  return true;
}

export async function handleSalesCadenceRoutes(req, res, ctx) {
  const {
    method, pathname, url, readBody, sendJson,
    state, saveState, auditLog, broadcast, actor,
    agency, activeLocation, pgPool
  } = ctx;
  const isCadenceRoute = pathname.startsWith('/api/crm/cadences')
    || pathname.startsWith('/api/crm/cadence-enrollments');
  if (!isCadenceRoute) return false;
  if (!requireTenant(ctx, sendJson, res)) return true;

  const agencyId = agency.id;
  const locationId = activeLocation.id;
  const actorId = actor?.user?.id || actor?.keyId || 'system';
  const tenantCtx = { agencyId, locationId, actorId };
  const queryUrl = url || new URL(req.url, `http://${req.headers?.host || 'localhost'}`);

  // Cadence definitions
  if (pathname === '/api/crm/cadences' && method === 'GET') {
    if (!requireScope(actor, 'contacts:read', res, sendJson)) return true;
    const filters = {
      status: queryUrl.searchParams.get('status') || null,
      search: queryUrl.searchParams.get('search') || null
    };
    if (pgPool) {
      const items = await runInTenantTx(pgPool, tenantCtx, tx => cadencesRepo.listCadences(tx, filters));
      sendJson(res, 200, { items, cadences: items, total: items.length });
      return true;
    }
    const items = (state.records?.salesCadences || []).filter(c =>
      c.agencyId === agencyId && c.locationId === locationId
      && (!filters.status || c.status === filters.status)
      && (!filters.search || c.name.toLowerCase().includes(filters.search.toLowerCase()))
    ).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    sendJson(res, 200, { items, cadences: items, total: items.length });
    return true;
  }

  if (pathname === '/api/crm/cadences' && method === 'POST') {
    if (!requireScope(actor, 'contacts:write', res, sendJson)) return true;
    const body = await readBody(req);
    let normalized;
    try { normalized = normalizeSalesCadence(body); }
    catch (err) {
      sendJson(res, 400, { error: err.message, code: err.code || 'INVALID_CADENCE' });
      return true;
    }
    if (pgPool) {
      try {
        const created = await runInTenantTx(pgPool, tenantCtx, tx =>
          cadencesRepo.createCadence(tx, normalized, actorId)
        );
        auditLog?.('crm.sales_cadences.created', actor, { cadenceId: created.id });
        broadcast?.('crm.sales_cadences.created', { id: created.id, name: created.name });
        sendJson(res, 201, created);
      } catch (err) {
        sendJson(res, err.code === 'INVALID_CADENCE' ? 400 : 500, {
          error: err.message || 'Could not create cadence', code: err.code || 'CADENCE_CREATE_FAILED'
        });
      }
      return true;
    }
    state.records.salesCadences = state.records.salesCadences || [];
    const created = {
      ...normalized,
      id: randomUUID(),
      agencyId,
      locationId,
      createdBy: actorId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    state.records.salesCadences.push(created);
    await saveState?.();
    auditLog?.('crm.sales_cadences.created', actor, { cadenceId: created.id });
    broadcast?.('crm.sales_cadences.created', { id: created.id, name: created.name });
    sendJson(res, 201, created);
    return true;
  }

  const cadenceMatch = pathname.match(/^\/api\/crm\/cadences\/([^/]+)$/);
  if (cadenceMatch && method === 'PATCH') {
    if (!requireScope(actor, 'contacts:write', res, sendJson)) return true;
    const cadenceId = cadenceMatch[1];
    const body = await readBody(req);
    if (pgPool) {
      try {
        const updated = await runInTenantTx(pgPool, tenantCtx, tx =>
          cadencesRepo.updateCadence(tx, cadenceId, body)
        );
        if (!updated) {
          sendJson(res, 404, { error: 'Cadence not found', code: 'CADENCE_NOT_FOUND' });
          return true;
        }
        auditLog?.('crm.sales_cadences.updated', actor, { cadenceId, status: updated.status });
        broadcast?.('crm.sales_cadences.updated', { cadenceId, status: updated.status });
        sendJson(res, 200, updated);
      } catch (err) {
        sendJson(res, 400, { error: err.message, code: err.code || 'INVALID_CADENCE' });
      }
      return true;
    }
    const existing = tenantRecord(state.records?.salesCadences, cadenceId, agencyId, locationId);
    if (!existing) {
      sendJson(res, 404, { error: 'Cadence not found', code: 'CADENCE_NOT_FOUND' });
      return true;
    }
    try {
      const updated = normalizeSalesCadence({
        name: body.name ?? existing.name,
        description: body.description ?? existing.description,
        status: body.status ?? existing.status,
        steps: body.steps ?? existing.steps,
        exitConditions: body.exitConditions ?? existing.exitConditions
      });
      Object.assign(existing, updated, { updatedAt: new Date().toISOString() });
      await saveState?.();
      auditLog?.('crm.sales_cadences.updated', actor, { cadenceId, status: existing.status });
      broadcast?.('crm.sales_cadences.updated', { cadenceId, status: existing.status });
      sendJson(res, 200, existing);
    } catch (err) {
      sendJson(res, 400, { error: err.message, code: err.code || 'INVALID_CADENCE' });
    }
    return true;
  }

  const enrollmentListPath = pathname === '/api/crm/cadences/enrollments';
  if (enrollmentListPath && method === 'GET') {
    if (!requireScope(actor, 'contacts:read', res, sendJson)) return true;
    const filters = {
      contactId: queryUrl.searchParams.get('contactId') || null,
      cadenceId: queryUrl.searchParams.get('cadenceId') || null,
      status: queryUrl.searchParams.get('status') || null,
      limit: Number(queryUrl.searchParams.get('limit')) || 100
    };
    if (pgPool) {
      const items = await runInTenantTx(pgPool, tenantCtx, tx => cadencesRepo.listEnrollments(tx, filters));
      sendJson(res, 200, { items, total: items.length });
      return true;
    }
    const items = (state.records?.salesCadenceEnrollments || []).filter(e =>
      e.agencyId === agencyId && e.locationId === locationId
      && (!filters.contactId || e.contactId === filters.contactId)
      && (!filters.cadenceId || e.cadenceId === filters.cadenceId)
      && (!filters.status || e.status === filters.status)
    ).slice(0, Math.min(200, Math.max(1, filters.limit)));
    sendJson(res, 200, { items, total: items.length });
    return true;
  }

  const enrollMatch = pathname.match(/^\/api\/crm\/cadences\/([^/]+)\/enrollments$/);
  if (method === 'POST' && enrollMatch) {
    if (!requireScope(actor, 'contacts:write', res, sendJson)) return true;
    const cadenceId = enrollMatch[1];
    const body = await readBody(req);
    if (!body.contactId || typeof body.contactId !== 'string') {
      sendJson(res, 400, { error: 'contactId is required', code: 'CONTACT_REQUIRED' });
      return true;
    }
    const requestedStart = body.startAt ? new Date(body.startAt) : new Date();
    if (!Number.isFinite(requestedStart.getTime())) {
      sendJson(res, 400, { error: 'startAt must be a valid date', code: 'INVALID_CADENCE_START_DATE' });
      return true;
    }
    const startAt = requestedStart.toISOString();
    if (pgPool) {
      try {
        const result = await runInTenantTx(pgPool, tenantCtx, async tx => {
          const cadence = await cadencesRepo.getCadence(tx, cadenceId);
          if (!cadence) return { error: 'CADENCE_NOT_FOUND', status: 404, message: 'Cadence not found' };
          if (cadence.status !== 'active') return { error: 'CADENCE_NOT_ACTIVE', status: 409, message: 'Only active cadences can accept enrollments' };
          const contact = await contactsRepo.getById(tx, body.contactId);
          if (!contact) return { error: 'CONTACT_NOT_FOUND', status: 404, message: 'Contact not found in the active location' };
          let opportunityId = body.opportunityId || null;
          if (opportunityId) {
            const opportunity = await opportunitiesRepo.getById(tx, opportunityId);
            if (!opportunity || opportunity.contactId !== contact.id) {
              return { error: 'OPPORTUNITY_CONTACT_MISMATCH', status: 400, message: 'The opportunity must belong to the selected contact' };
            }
          }
          return cadencesRepo.createEnrollment(tx, {
            cadenceId, contact, opportunityId,
            assignedTo: body.assignedTo || null,
            startAt,
            enrolledBy: actorId
          });
        });
        if (result.error) {
          sendJson(res, result.status, { error: result.message, code: result.error });
          return true;
        }
        auditLog?.('crm.sales_cadences.enrolled', actor, { enrollmentId: result.enrollment.id, cadenceId });
        broadcast?.('crm.sales_cadences.enrolled', { enrollmentId: result.enrollment.id, contactId: result.enrollment.contactId });
        sendJson(res, 201, result);
      } catch (err) {
        const duplicate = err.code === '23505';
        sendJson(res, duplicate ? 409 : (err.code === 'CADENCE_NOT_ACTIVE' ? 409 : 400), {
          error: duplicate ? 'This contact is already actively enrolled in this cadence' : err.message,
          code: duplicate ? 'CADENCE_ALREADY_ENROLLED' : (err.code || 'CADENCE_ENROLLMENT_FAILED')
        });
      }
      return true;
    }

    state.records.salesCadences = state.records.salesCadences || [];
    const cadence = tenantRecord(state.records.salesCadences, cadenceId, agencyId, locationId);
    if (!cadence) { sendJson(res, 404, { error: 'Cadence not found', code: 'CADENCE_NOT_FOUND' }); return true; }
    if (cadence.status !== 'active') { sendJson(res, 409, { error: 'Only active cadences can accept enrollments', code: 'CADENCE_NOT_ACTIVE' }); return true; }
    const contact = tenantRecord(state.records.contacts, body.contactId, agencyId, locationId);
    if (!contact) { sendJson(res, 404, { error: 'Contact not found in the active location', code: 'CONTACT_NOT_FOUND' }); return true; }
    const opportunity = body.opportunityId
      ? tenantRecord(state.records.opportunities, body.opportunityId, agencyId, locationId)
      : null;
    if (body.opportunityId && (!opportunity || opportunity.contactId !== contact.id)) {
      sendJson(res, 400, { error: 'The opportunity must belong to the selected contact', code: 'OPPORTUNITY_CONTACT_MISMATCH' });
      return true;
    }
    state.records.salesCadenceEnrollments = state.records.salesCadenceEnrollments || [];
    const duplicate = state.records.salesCadenceEnrollments.some(e =>
      e.agencyId === agencyId && e.locationId === locationId && e.cadenceId === cadenceId
      && e.contactId === contact.id && e.opportunityId === (body.opportunityId || null)
      && ['active', 'paused'].includes(e.status)
    );
    if (duplicate) { sendJson(res, 409, { error: 'This contact is already actively enrolled in this cadence', code: 'CADENCE_ALREADY_ENROLLED' }); return true; }

    const enrollmentId = randomUUID();
    const plan = buildCadenceTaskPlan({
      cadence, enrollmentId, contact, opportunityId: body.opportunityId || null,
      assignedTo: body.assignedTo || actorId, startAt
    });
    const now = new Date().toISOString();
    const enrollment = {
      id: enrollmentId, agencyId, locationId, cadenceId, cadenceName: cadence.name,
      contactId: contact.id, opportunityId: body.opportunityId || null,
      status: 'active', totalSteps: plan.length, completedSteps: 0,
      startAt, startedAt: now, createdAt: now, updatedAt: now, enrolledBy: actorId
    };
    state.records.salesCadenceEnrollments.push(enrollment);
    state.records.tasks = state.records.tasks || [];
    state.records.salesCadenceStepExecutions = state.records.salesCadenceStepExecutions || [];
    const tasks = plan.map(item => ({
      ...item,
      id: randomUUID(),
      agencyId, locationId,
      ownerUserId: actorId,
      createdBy: actorId,
      completedAt: null,
      createdAt: now,
      updatedAt: now
    }));
    state.records.tasks.push(...tasks);
    state.records.salesCadenceStepExecutions.push(...tasks.map(task => ({
      id: randomUUID(), agencyId, locationId,
      enrollmentId, cadenceStepId: task.cadenceStepId, stepType: task.cadenceStepType,
      taskId: task.id, status: 'scheduled', scheduledAt: task.dueDate
    })));
    tasks.forEach(task => pushCadenceEvent(state, {
      agencyId, locationId, cadenceId, enrollmentId, contactId: contact.id,
      opportunityId: body.opportunityId || null, type: 'step_task_created', actorId,
      details: { taskId: task.id, stepId: task.cadenceStepId, stepType: task.cadenceStepType, dueDate: task.dueDate }
    }));
    pushCadenceEvent(state, {
      agencyId, locationId, cadenceId, enrollmentId, contactId: contact.id,
      opportunityId: body.opportunityId || null, type: 'enrolled', actorId,
      details: { cadenceName: cadence.name, taskCount: tasks.length, startAt }
    });
    await saveState?.();
    sendJson(res, 201, { enrollment, cadence, tasks });
    return true;
  }

  const enrollmentMatch = pathname.match(/^\/api\/crm\/cadence-enrollments\/([^/]+)$/);
  if (enrollmentMatch && method === 'PATCH') {
    if (!requireScope(actor, 'contacts:write', res, sendJson)) return true;
    const enrollmentId = enrollmentMatch[1];
    const body = await readBody(req);
    const status = body.status;
    if (!['active', 'paused', 'stopped'].includes(status)) {
      sendJson(res, 400, { error: 'status must be active, paused or stopped', code: 'INVALID_ENROLLMENT_STATE' });
      return true;
    }
    if (pgPool) {
      const result = await runInTenantTx(pgPool, tenantCtx, tx =>
        cadencesRepo.updateEnrollmentStatus(tx, enrollmentId, status, actorId, body.reason || null)
      );
      if (!result) { sendJson(res, 404, { error: 'Enrollment not found', code: 'ENROLLMENT_NOT_FOUND' }); return true; }
      auditLog?.('crm.sales_cadences.enrollment_updated', actor, { enrollmentId, status });
      broadcast?.('crm.sales_cadences.enrollment_updated', { enrollmentId, status });
      sendJson(res, 200, result);
      return true;
    }
    const enrollment = tenantRecord(state.records?.salesCadenceEnrollments, enrollmentId, agencyId, locationId);
    if (!enrollment) { sendJson(res, 404, { error: 'Enrollment not found', code: 'ENROLLMENT_NOT_FOUND' }); return true; }
    if (['completed', 'stopped'].includes(enrollment.status)) { sendJson(res, 409, { error: 'This enrollment is already terminal', code: 'ENROLLMENT_TERMINAL' }); return true; }
    const previousStatus = enrollment.status;
    enrollment.status = status;
    enrollment.updatedAt = new Date().toISOString();
    if (status === 'paused' || status === 'stopped') {
      if (status === 'stopped') {
        enrollment.stopReason = body.reason || 'manual_stop';
        enrollment.stoppedAt = enrollment.updatedAt;
      }
      for (const task of (state.records.tasks || [])) {
        if (task.cadenceEnrollmentId === enrollmentId && ['pending', 'in_progress'].includes(task.status)) {
          task.status = 'cancelled';
          task.updatedAt = enrollment.updatedAt;
        }
      }
      if (status === 'stopped') {
        for (const step of (state.records.salesCadenceStepExecutions || [])) {
          if (step.enrollmentId === enrollmentId && step.status === 'scheduled') step.status = 'cancelled';
        }
      }
    }
    if (status === 'active' && previousStatus === 'paused') {
      const scheduledTaskIds = new Set((state.records.salesCadenceStepExecutions || [])
        .filter(step => step.enrollmentId === enrollmentId && step.status === 'scheduled')
        .map(step => step.taskId));
      for (const task of (state.records.tasks || [])) {
        if (task.cadenceEnrollmentId === enrollmentId && scheduledTaskIds.has(task.id) && task.status === 'cancelled') {
          task.status = 'pending';
          task.updatedAt = enrollment.updatedAt;
        }
      }
    }
    pushCadenceEvent(state, {
      agencyId, locationId, cadenceId: enrollment.cadenceId, enrollmentId,
      contactId: enrollment.contactId, opportunityId: enrollment.opportunityId,
      type: status === 'stopped' ? 'stopped' : (status === 'paused' ? 'paused' : 'resumed'),
      actorId, details: { previousStatus, reason: body.reason || null }
    });
    await saveState?.();
    sendJson(res, 200, enrollment);
    return true;
  }

  return false;
}
