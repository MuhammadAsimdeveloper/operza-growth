/**
 * ============================================================================
 * Operza Tasks Domain Router — TenantTx Boundary
 * ============================================================================
 */

import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';
import { createTasksRepository } from '../../../packages/db/lib/tasks-repository.mjs';
import { createSalesCadencesRepository } from '../../../packages/db/lib/sales-cadences-repository.mjs';
import { resolveActorPolicyContext } from '../../../packages/db/lib/agency-access-policies-repository.mjs';
import {
  bindActorToTenantContext,
  checkActorPermission,
  evaluateDataAccess,
  filterRecordsByAccessPolicy
} from '../../../packages/platform-core/src/security/route-authz.mjs';

const tasksRepo = createTasksRepository();
const cadencesRepo = createSalesCadencesRepository();

function checkScope(actor, requiredScope, alternativeScopes = []) {
  return checkActorPermission(actor, requiredScope, alternativeScopes);
}

function stripTenantFields(body) {
  if (!body || typeof body !== 'object') return {};
  const { agencyId: _a, locationId: _l, ...rest } = body;
  return rest;
}

export async function handleTasksRoutes(req, res, ctx) {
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
    randomUUID
  } = ctx;

  const isTasksPath =
    pathname === '/api/crm/tasks' ||
    pathname.startsWith('/api/crm/tasks/') ||
    pathname === '/api/tasks' ||
    pathname.startsWith('/api/tasks/');

  if (!isTasksPath) return false;

  const agencyId = agency?.id;
  const locationId = activeLocation?.id;
  const actorId = actor?.user?.id || 'system';
  const policyActor = bindActorToTenantContext(actor, { agencyId, locationId });
  const queryUrl = url || new URL(req.url || '/', `http://${req.headers?.host || 'localhost'}`);

  const taskId = pathname === '/api/crm/tasks' || pathname === '/api/tasks'
    ? null
    : pathname.replace(/^\/api\/(?:crm\/)?tasks\//, '').trim();

  let _cachedPolicyCtx = null;
  const getPolicyContext = async () => {
    if (_cachedPolicyCtx) return _cachedPolicyCtx;
    _cachedPolicyCtx = await resolveActorPolicyContext({
      pgPool,
      runInTenantTx,
      state,
      agencyId,
      locationId,
      actorId,
      module: 'crm'
    });
    return _cachedPolicyCtx;
  };
  const checkTaskAccess = async (perm, resource) => {
    const policyCtx = await getPolicyContext();
    return evaluateDataAccess({
      actor: policyActor, permission: perm, module: 'crm', resource, policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId
    });
  };

  if (method === 'GET' && !taskId) {
    if (!checkScope(actor, 'tasks:read', ['contacts:read'])) {
      sendJson(res, 403, { error: 'Forbidden: tasks:read required', code: 'FORBIDDEN' });
      return true;
    }
    const status = queryUrl.searchParams.get('status') || null;
    const contactId = queryUrl.searchParams.get('contactId') || null;
    const opportunityId = queryUrl.searchParams.get('opportunityId') || null;
    const assignedTo = queryUrl.searchParams.get('assignedTo') || null;
    const policyCtx = await getPolicyContext();

    if (pgPool) {
      const rawRows = await runInTenantTx(pgPool, { agencyId, locationId, actorId }, tx =>
        tasksRepo.listTasks(tx, { agencyId, locationId, status, contactId, opportunityId, assignedTo })
      );
      const rows = filterRecordsByAccessPolicy({ actor: policyActor, permission: 'tasks:read', module: 'crm', records: rawRows, policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId });
      sendJson(res, 200, { data: rows, tasks: rows, total: rows.length });
      return true;
    }

    state.records.tasks = state.records.tasks || [];
    let rows = filterRecordsByAccessPolicy({
      actor: policyActor,
      permission: 'tasks:read',
      module: 'crm',
      records: state.records.tasks.filter(t => t.agencyId === agencyId && (!locationId || t.locationId === locationId)),
      policies: policyCtx.policies,
      teamIds: policyCtx.teamIds,
      locationId
    });
    if (status) rows = rows.filter(t => t.status === status);
    if (contactId) rows = rows.filter(t => t.contactId === contactId);
    if (opportunityId) rows = rows.filter(t => t.opportunityId === opportunityId);
    if (assignedTo) rows = rows.filter(t => t.assignedTo === assignedTo);
    sendJson(res, 200, { data: rows, tasks: rows, total: rows.length });
    return true;
  }

  if (method === 'POST' && !taskId) {
    if (!checkScope(actor, 'tasks:write', ['contacts:write'])) {
      sendJson(res, 403, { error: 'Forbidden: tasks:write required', code: 'FORBIDDEN' });
      return true;
    }
    const body = stripTenantFields(await readBody(req));
    delete body.createdBy;
    const policyCtx = await getPolicyContext();
    const scopeCheck = evaluateDataAccess({ actor: policyActor, permission: 'tasks:write', module: 'crm', policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId });
    if (scopeCheck.effectiveScope !== 'agency') {
      delete body.ownerUserId;
      delete body.teamId;
    }
    if (!body.title || !String(body.title).trim()) {
      sendJson(res, 400, { error: 'Task title is required' });
      return true;
    }
    if (body.contactId) {
      if (pgPool) {
        const cRes = await runInTenantTx(pgPool, { agencyId, locationId, actorId }, tx =>
          tx.query(`SELECT id, agency_id, location_id, body FROM location_records WHERE agency_id = $1 AND location_id = $2 AND id = $3 AND collection = 'contacts'`, [agencyId, locationId, body.contactId])
        );
        const row = cRes.rows?.[0];
        if (row) {
          const parsedBody = typeof row.body === 'string' ? JSON.parse(row.body) : (row.body || {});
          if (!(await checkTaskAccess('contacts:read', { ...parsedBody, id: row.id, agencyId: row.agency_id, locationId: row.location_id })).allowed) {
            sendJson(res, 403, { error: 'Access denied to referenced contact', code: 'FORBIDDEN' });
            return true;
          }
        }
      } else {
        const parentContact = (state.records?.contacts || []).find(c => c.id === body.contactId && c.agencyId === agencyId);
        if (parentContact && !(await checkTaskAccess('contacts:read', parentContact)).allowed) {
          sendJson(res, 403, { error: 'Access denied to referenced contact', code: 'FORBIDDEN' });
          return true;
        }
      }
    }
    if (body.opportunityId) {
      if (pgPool) {
        const oRes = await runInTenantTx(pgPool, { agencyId, locationId, actorId }, tx =>
          tx.query(`SELECT * FROM opportunities WHERE agency_id = $1 AND location_id = $2 AND id = $3`, [agencyId, locationId, body.opportunityId])
        );
        const oppRow = oRes.rows?.[0];
        if (oppRow && !(await checkTaskAccess('opportunities:read', { ...oppRow, agencyId: oppRow.agency_id, locationId: oppRow.location_id, ownerId: oppRow.owner_id })).allowed) {
          sendJson(res, 403, { error: 'Access denied to referenced opportunity', code: 'FORBIDDEN' });
          return true;
        }
      } else {
        const parentOpp = (state.records?.opportunities || []).find(o => o.id === body.opportunityId && o.agencyId === agencyId);
        if (parentOpp && !(await checkTaskAccess('opportunities:read', parentOpp)).allowed) {
          sendJson(res, 403, { error: 'Access denied to referenced opportunity', code: 'FORBIDDEN' });
          return true;
        }
      }
    }

    let created;
    if (pgPool) {
      created = await runInTenantTx(pgPool, { agencyId, locationId, actorId }, tx =>
        tasksRepo.createTask(tx, { ...body, agencyId, locationId, ownerUserId: body.ownerUserId || actorId, createdBy: actorId })
      );
    } else {
      state.records.tasks = state.records.tasks || [];
      created = {
        id: randomUUID(),
        agencyId,
        locationId,
        ownerUserId: body.ownerUserId || actorId,
        createdBy: actorId,
        title: String(body.title).trim(),
        notes: body.notes || '',
        contactId: body.contactId || null,
        opportunityId: body.opportunityId || null,
        assignedTo: body.assignedTo || null,
        priority: body.priority || 'medium',
        status: body.status || 'pending',
        dueDate: body.dueDate || null,
        completedAt: body.status === 'completed' ? new Date().toISOString() : null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      state.records.tasks.push(created);
      await saveState();
    }

    auditLog?.('task.created', actor, { taskId: created.id, title: created.title });
    broadcast?.('crm.task.created', { id: created.id, title: created.title });
    sendJson(res, 201, created);
    return true;
  }

  if (method === 'GET' && taskId) {
    if (!checkScope(actor, 'tasks:read', ['contacts:read'])) {
      sendJson(res, 403, { error: 'Forbidden: tasks:read required', code: 'FORBIDDEN' });
      return true;
    }
    const found = pgPool
      ? await runInTenantTx(pgPool, { agencyId, locationId, actorId }, tx =>
          tasksRepo.getTask(tx, { agencyId, locationId, id: taskId })
        )
      : (state.records?.tasks || []).find(t => t.id === taskId && t.agencyId === agencyId && (!locationId || t.locationId === locationId));
    if (!found) {
      sendJson(res, 404, { error: 'Task not found' });
      return true;
    }
    const access = await checkTaskAccess('tasks:read', found);
    if (!access.allowed) {
      sendJson(res, 403, { error: 'Access denied to this task', code: access.reasonCode });
      return true;
    }
    sendJson(res, 200, found);
    return true;
  }

  if ((method === 'PUT' || method === 'PATCH') && taskId) {
    if (!checkScope(actor, 'tasks:write', ['contacts:write'])) {
      sendJson(res, 403, { error: 'Forbidden: tasks:write required', code: 'FORBIDDEN' });
      return true;
    }
    const body = stripTenantFields(await readBody(req));
    delete body.createdBy;
    const policyCtx = await getPolicyContext();
    const putScope = evaluateDataAccess({ actor: policyActor, permission: 'tasks:write', module: 'crm', policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId });
    if (putScope.effectiveScope !== 'agency') {
      delete body.ownerUserId;
      delete body.teamId;
    }
    let updated;
    if (pgPool) {
      const existing = await runInTenantTx(pgPool, { agencyId, locationId, actorId }, tx =>
        tasksRepo.getTask(tx, { agencyId, locationId, id: taskId })
      );
      if (!existing) { sendJson(res, 404, { error: 'Task not found' }); return true; }
      const access = await checkTaskAccess('tasks:write', existing);
      if (!access.allowed) { sendJson(res, 403, { error: 'Access denied to update this task', code: access.reasonCode }); return true; }
      updated = await runInTenantTx(pgPool, { agencyId, locationId, actorId }, async tx => {
        const saved = await tasksRepo.updateTask(tx, { agencyId, locationId, id: taskId, patch: body });
        if (saved?.status === 'completed') {
          await cadencesRepo.completeTaskStep(tx, { taskId, actorId });
        }
        return saved;
      });
    } else {
      const task = (state.records?.tasks || []).find(
        t => t.id === taskId && t.agencyId === agencyId && (!locationId || t.locationId === locationId)
      );
      if (task) {
        const access = await checkTaskAccess('tasks:write', task);
        if (!access.allowed) { sendJson(res, 403, { error: 'Access denied to update this task', code: access.reasonCode }); return true; }
        if (body.title) task.title = String(body.title).trim();
        if (body.notes !== undefined) task.notes = body.notes;
        if (body.assignedTo !== undefined) task.assignedTo = body.assignedTo;
        if (body.priority) task.priority = body.priority;
        if (body.dueDate !== undefined) task.dueDate = body.dueDate;
        if (body.status) {
          task.status = body.status;
          task.completedAt = body.status === 'completed' ? (task.completedAt || new Date().toISOString()) : null;
          if (body.status === 'completed') {
            const step = (state.records?.salesCadenceStepExecutions || []).find(
              item => item.taskId === task.id && item.status === 'scheduled'
            );
            if (step) {
              step.status = 'completed';
              step.completedAt = task.completedAt;
              const enrollment = (state.records.salesCadenceEnrollments || []).find(
                item => item.id === step.enrollmentId && item.agencyId === agencyId && item.locationId === locationId
              );
              if (enrollment && enrollment.status === 'active') {
                enrollment.completedSteps = (state.records.salesCadenceStepExecutions || []).filter(
                  item => item.enrollmentId === enrollment.id && item.status === 'completed'
                ).length;
                if (enrollment.completedSteps >= enrollment.totalSteps) {
                  enrollment.status = 'completed';
                  enrollment.completedAt = task.completedAt;
                }
                enrollment.updatedAt = task.completedAt;
                state.records.salesCadenceEvents = state.records.salesCadenceEvents || [];
                state.records.salesCadenceEvents.push({
                  id: randomUUID(), agencyId, locationId, cadenceId: enrollment.cadenceId,
                  enrollmentId: enrollment.id, contactId: enrollment.contactId,
                  opportunityId: enrollment.opportunityId || null,
                  type: enrollment.status === 'completed' ? 'completed' : 'step_completed',
                  actorId, details: { taskId: task.id, stepId: step.cadenceStepId },
                  date: task.completedAt
                });
              }
            }
          }
        }
        task.updatedAt = new Date().toISOString();
        await saveState();
        updated = task;
      }
    }
    if (!updated) {
      sendJson(res, 404, { error: 'Task not found' });
      return true;
    }
    auditLog?.('task.updated', actor, { taskId, status: updated.status });
    broadcast?.('crm.task.updated', { id: taskId, status: updated.status });
    sendJson(res, 200, updated);
    return true;
  }

  if (method === 'DELETE' && taskId) {
    if (!checkScope(actor, 'tasks:write', ['contacts:write'])) {
      sendJson(res, 403, { error: 'Forbidden: tasks:write required', code: 'FORBIDDEN' });
      return true;
    }
    let deleted = false;
    if (pgPool) {
      const existing = await runInTenantTx(pgPool, { agencyId, locationId, actorId }, tx =>
        tasksRepo.getTask(tx, { agencyId, locationId, id: taskId })
      );
      if (!existing) { sendJson(res, 404, { error: 'Task not found' }); return true; }
      const access = await checkTaskAccess('tasks:write', existing);
      if (!access.allowed) { sendJson(res, 403, { error: 'Access denied to delete this task', code: access.reasonCode }); return true; }
      deleted = await runInTenantTx(pgPool, { agencyId, locationId, actorId }, tx =>
        tasksRepo.deleteTask(tx, { agencyId, locationId, id: taskId })
      );
    } else {
      state.records.tasks = state.records.tasks || [];
      const idx = state.records.tasks.findIndex(
        t => t.id === taskId && t.agencyId === agencyId && (!locationId || t.locationId === locationId)
      );
      if (idx !== -1) {
        const access = await checkTaskAccess('tasks:write', state.records.tasks[idx]);
        if (!access.allowed) { sendJson(res, 403, { error: 'Access denied to delete this task', code: access.reasonCode }); return true; }
        state.records.tasks.splice(idx, 1);
        await saveState();
        deleted = true;
      }
    }
    if (!deleted) {
      sendJson(res, 404, { error: 'Task not found' });
      return true;
    }
    auditLog?.('task.deleted', actor, { taskId });
    sendJson(res, 200, { success: true, id: taskId });
    return true;
  }

  return false;
}
