/**
 * ============================================================================
 * Operza Contacts Domain Router — TenantTx & ContactsRepository Boundary
 * ============================================================================
 * Handles all contact aggregate endpoints: CRUD, search, pagination, sorting,
 * tag filtering, bulk tagging, formula-defended CSV import/export, atomic contact
 * merging with relational re-linking, activity timelines, and portal access toggles.
 *
 * For database-backed environments (pgPool present), PostgreSQL Row Level
 * Security via TenantTx is the sole authoritative persistence mechanism.
 * In-memory / JSON persistence is strictly isolated as a fallback for zero-config
 * local development and offline testing (!pgPool).
 */

import { parseAndValidateCsvImport, exportContactsToCsv } from '../../../packages/platform-core/src/csv-transfer.mjs';
import { createContactsRepository } from '../../../packages/db/lib/contacts-repository.mjs';
import { createAgencyAccessPoliciesRepository, resolveActorPolicyContext } from '../../../packages/db/lib/agency-access-policies-repository.mjs';
import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';
import {
  bindActorToTenantContext,
  checkActorPermission,
  evaluateDataAccess,
  filterRecordsByAccessPolicy
} from '../../../packages/platform-core/src/security/route-authz.mjs';

const contactsRepo = createContactsRepository();
const policiesRepo = createAgencyAccessPoliciesRepository();

/**
 * Handles all contact-related HTTP requests.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {any} ctx
 * @returns {Promise<boolean>} - true if request was handled, false if unhandled
 */
export async function handleContactsRoutes(req, res, ctx) {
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
    randomUUID,
    parseCSV,
    pgPool,
    triggerWorkflowExecution,
    dispatchZapierEvent,
    zapierRepository,
    syncRelationalWrite
  } = ctx;

  if (!pathname.startsWith('/api/crm/contacts')) {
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

  // Helper to ensure tenant context is present
  function requireTenantContext() {
    if (!tenantCtx || !tenantCtx.agencyId || !tenantCtx.locationId) {
      sendJson(res, 400, { error: 'Active agency and location context required', code: 'TENANT_CONTEXT_REQUIRED' });
      return false;
    }
    return true;
  }

  function requirePerm(perm) {
    if (!checkActorPermission(actor, perm)) {
      sendJson(res, 403, { error: `Forbidden: missing permission '${perm}'`, code: 'FORBIDDEN' });
      return false;
    }
    return true;
  }

  async function loadPolicyContext() {
    return resolveActorPolicyContext({
      pgPool,
      runInTenantTx,
      state,
      agencyId: agency?.id,
      locationId: activeLocation?.id,
      actorId: tenantCtx?.actorId,
      module: 'crm'
    });
  }

  function checkRecordAccess(perm, resource, policyCtx = { policies: [], teamIds: [] }) {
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

  // ─────────────────────────────────────────────────────────────────────────
  // 1. Bulk Tag Contacts: POST /api/crm/contacts/bulk-tag
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'POST' && pathname === '/api/crm/contacts/bulk-tag') {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:write')) return true;
    const body = await readBody(req);
    const { contactIds, tag } = body;
    if (!Array.isArray(contactIds) || !tag) {
      sendJson(res, 400, { error: 'contactIds array and tag required' });
      return true;
    }

    const policyCtx = await loadPolicyContext();
    let authorizedIds = [];
    let updated = 0;
    if (pgPool) {
      const checkRes = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        const targets = [];
        for (const id of contactIds) {
          const c = await contactsRepo.getById(tx, id);
          if (c) targets.push(c);
        }
        const denied = targets.filter(c => !checkRecordAccess('contacts:write', c, policyCtx).allowed);
        if (denied.length > 0) return { forbidden: true, count: 0 };
        const allowedIds = targets.map(c => c.id);
        const count = allowedIds.length > 0 ? await contactsRepo.bulkTag(tx, { contactIds: allowedIds, tag }) : 0;
        return { forbidden: false, count };
      });
      if (checkRes.forbidden) {
        sendJson(res, 403, { error: 'Access denied to one or more selected contacts', code: 'OWNERSHIP_REQUIRED' });
        return true;
      }
      updated = checkRes.count;
    } else {
      state.records.contacts = state.records.contacts || [];
      const found = [];
      for (const id of contactIds) {
        const contact = state.records.contacts.find(
          c => c.id === id && c.agencyId === agency.id && c.locationId === activeLocation.id
        );
        if (contact) found.push(contact);
      }
      if (found.some(c => !checkRecordAccess('contacts:write', c, policyCtx).allowed)) {
        sendJson(res, 403, { error: 'Access denied to one or more selected contacts', code: 'OWNERSHIP_REQUIRED' });
        return true;
      }
      for (const contact of found) {
        contact.tags = Array.from(new Set([...(contact.tags || []), tag]));
        contact.updatedAt = new Date().toISOString();
        updated++;
      }
      await saveState();
    }

    auditLog('crm.contacts.bulk_tag', actor, { tag, count: updated });
    broadcast('crm.contacts.bulk_updated', { tag, count: updated });
    sendJson(res, 200, { success: true, updated });
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 2. Import Contacts: POST /api/crm/contacts/import
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'POST' && pathname === '/api/crm/contacts/import') {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:write')) return true;
    const body = await readBody(req);
    const csvText = body.csv || body.data || '';
    if (!csvText) {
      sendJson(res, 400, { error: 'csv field with CSV text is required' });
      return true;
    }

    let existingContacts = [];
    if (pgPool) {
      const listRes = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        return contactsRepo.list(tx, { limit: 10000 });
      });
      existingContacts = listRes.data;
    } else {
      state.records.contacts = state.records.contacts || [];
      existingContacts = state.records.contacts.filter(
        c => c.agencyId === agency.id && c.locationId === activeLocation.id
      );
    }

    let parsedPlan = null;
    try {
      parsedPlan = parseAndValidateCsvImport({
        text: csvText,
        agencyId: agency.id,
        locationId: activeLocation.id,
        existingContacts: body.allowDuplicates ? [] : existingContacts
      });
    } catch {
      parsedPlan = null;
    }

    const imported = [];
    const toImportRows = [];

    if (parsedPlan && parsedPlan.validRecords.length > 0) {
      for (const item of parsedPlan.validRecords) {
        toImportRows.push({
          firstName: item.firstName || '',
          lastName: item.lastName || '',
          email: item.email || '',
          phone: item.phone || '',
          company: item.company || '',
          source: 'CSV Import',
          tags: item.tags?.length ? item.tags : ['imported'],
          leadScore: item.leadScore || 0,
          status: 'lead',
          notes: ''
        });
      }
    } else if (typeof parseCSV === 'function') {
      const rows = parseCSV(csvText);
      for (const row of rows) {
        toImportRows.push({
          firstName: row.firstName || row.first_name || row.name || '',
          lastName: row.lastName || row.last_name || '',
          email: row.email || '',
          phone: row.phone || '',
          company: row.company || '',
          source: 'CSV Import',
          tags: row.tags ? row.tags.split(';').map(t => t.trim()) : ['imported'],
          status: row.status || 'lead',
          notes: row.notes || ''
        });
      }
    }

    if (pgPool && toImportRows.length > 0) {
      await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        for (const item of toImportRows) {
          const contact = await contactsRepo.create(tx, {
            ...item,
            ownerUserId: tenantCtx.actorId,
            createdBy: tenantCtx.actorId
          });
          imported.push(contact);
        }
      });
    } else if (!pgPool) {
      state.records.contacts = state.records.contacts || [];
      for (const item of toImportRows) {
        const contact = {
          ...item,
          id: randomUUID(),
          agencyId: agency.id,
          locationId: activeLocation.id,
          ownerUserId: tenantCtx.actorId,
          createdBy: tenantCtx.actorId,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        imported.push(contact);
        state.records.contacts.push(contact);
      }
      await saveState();
    }

    auditLog('crm.contacts.import', actor, { count: imported.length });
    broadcast('crm.contacts.imported', { count: imported.length });
    sendJson(res, 201, {
      success: true,
      imported: imported.length,
      contacts: imported.map(c => ({ id: c.id, name: `${c.firstName} ${c.lastName}`.trim(), email: c.email })),
      plan: parsedPlan ? { rowCount: parsedPlan.rowCount, duplicateCount: parsedPlan.duplicateCount } : null
    });
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 3. Export Contacts: GET / POST /api/crm/contacts/export-csv
  // ─────────────────────────────────────────────────────────────────────────
  if ((method === 'GET' || method === 'POST') && pathname === '/api/crm/contacts/export-csv') {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:read')) return true;
    const policyCtx = await loadPolicyContext();
    const filterFn = rec => checkRecordAccess('contacts:read', rec, policyCtx).allowed;
    let tenantContacts = [];
    if (pgPool) {
      const listRes = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        return contactsRepo.list(tx, { limit: 1000, maxLimit: 1000, filterFn });
      });
      tenantContacts = listRes.data;
    } else {
      state.records.contacts = state.records.contacts || [];
      tenantContacts = state.records.contacts.filter(
        c => c.agencyId === agency.id && c.locationId === activeLocation.id
      ).filter(filterFn).slice(0, 1000);
    }

    const csvOutput = exportContactsToCsv({ contacts: tenantContacts });
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="contacts-export.csv"'
    });
    res.end(csvOutput);
    return true;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 4. Contact Merge / Dedup: POST /api/crm/contacts/merge
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'POST' && pathname === '/api/crm/contacts/merge') {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:write')) return true;
    const body = await readBody(req);
    const { primaryId, mergeIds } = body;
    if (!primaryId || !Array.isArray(mergeIds) || mergeIds.length === 0) {
      sendJson(res, 400, { error: 'primaryId and mergeIds array required' });
      return true;
    }

    const policyCtx = await loadPolicyContext();

    if (pgPool) {
      try {
        const mergeResult = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
          const primary = await contactsRepo.getById(tx, primaryId);
          if (!primary) {
            const err = new Error('Primary contact not found');
            err.code = 'CONTACT_NOT_FOUND';
            throw err;
          }
          if (!checkRecordAccess('contacts:write', primary, policyCtx).allowed) {
            const err = new Error('Access denied to primary contact');
            err.code = 'ACCESS_DENIED';
            throw err;
          }
          for (const mergeId of mergeIds) {
            if (mergeId === primaryId) continue;
            const sec = await contactsRepo.getById(tx, mergeId);
            if (!sec) {
              const err = new Error(`Secondary contact ${mergeId} not found`);
              err.code = 'SECONDARY_CONTACT_NOT_FOUND';
              throw err;
            }
            if (!checkRecordAccess('contacts:write', sec, policyCtx).allowed) {
              const err = new Error('Access denied to secondary contact');
              err.code = 'ACCESS_DENIED';
              throw err;
            }
            const oppRes = await tx.query('SELECT * FROM opportunities WHERE agency_id = $1 AND location_id = $2 AND contact_id = $3', [agency.id, activeLocation.id, mergeId]);
            if ((oppRes.rows || []).some(o => !evaluateDataAccess({ actor: policyActor, permission: 'opportunities:write', module: 'crm', resource: { ...o, agencyId: o.agency_id, locationId: o.location_id, ownerUserId: o.owner_id }, policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation.id }).allowed)) {
              const err = new Error('Access denied to linked opportunity on secondary contact');
              err.code = 'ACCESS_DENIED';
              throw err;
            }
            const taskRes = await tx.query('SELECT * FROM tasks WHERE agency_id = $1 AND location_id = $2 AND contact_id = $3', [agency.id, activeLocation.id, mergeId]);
            if ((taskRes.rows || []).some(t => !evaluateDataAccess({ actor: policyActor, permission: 'tasks:write', module: 'crm', resource: { ...t, agencyId: t.agency_id, locationId: t.location_id, ownerUserId: t.owner_user_id, assignedTo: t.assigned_to, teamId: t.team_id }, policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation.id }).allowed)) {
              const err = new Error('Access denied to linked task on secondary contact');
              err.code = 'ACCESS_DENIED';
              throw err;
            }
          }
          return contactsRepo.merge(tx, { primaryId, mergeIds });
        });
        auditLog('crm.contacts.merge', actor, { primaryId, mergedIds: mergeResult.mergedIds });
        sendJson(res, 200, {
          success: true,
          primaryId,
          mergedCount: mergeResult.mergedCount,
          mergedIds: mergeResult.mergedIds
        });
        return true;
      } catch (err) {
        if (err.code === 'ACCESS_DENIED') {
          sendJson(res, 403, { error: err.message, code: 'OWNERSHIP_REQUIRED' });
          return true;
        }
        if (err.code === 'CONTACT_NOT_FOUND') {
          sendJson(res, 404, { error: 'Primary contact not found' });
          return true;
        }
        if (err.code === 'SECONDARY_CONTACT_NOT_FOUND') {
          sendJson(res, 404, { error: err.message });
          return true;
        }
        throw err;
      }
    } else {
      // Local in-memory fallback
      const contacts = state.records.contacts || [];
      const primary = contacts.find(c => c.id === primaryId && c.agencyId === agency.id && c.locationId === activeLocation.id);
      if (!primary) {
        sendJson(res, 404, { error: 'Primary contact not found' });
        return true;
      }
      if (!checkRecordAccess('contacts:write', primary, policyCtx).allowed) {
        sendJson(res, 403, { error: 'Access denied to primary contact', code: 'OWNERSHIP_REQUIRED' });
        return true;
      }
      for (const mergeId of mergeIds) {
        if (mergeId === primaryId) continue;
        const sec = contacts.find(c => c.id === mergeId && c.agencyId === agency.id && c.locationId === activeLocation.id);
        if (sec && !checkRecordAccess('contacts:write', sec, policyCtx).allowed) {
          sendJson(res, 403, { error: 'Access denied to secondary contact', code: 'OWNERSHIP_REQUIRED' });
          return true;
        }
        const linkedOpps = (state.records.opportunities || []).filter(o => o.contactId === mergeId && o.agencyId === agency.id);
        if (linkedOpps.some(o => !evaluateDataAccess({ actor: policyActor, permission: 'opportunities:write', module: 'crm', resource: o, policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation.id }).allowed)) {
          sendJson(res, 403, { error: 'Access denied to linked opportunity on secondary contact', code: 'OWNERSHIP_REQUIRED' });
          return true;
        }
        const linkedTasks = (state.records.tasks || []).filter(t => t.contactId === mergeId && t.agencyId === agency.id);
        if (linkedTasks.some(t => !evaluateDataAccess({ actor: policyActor, permission: 'tasks:write', module: 'crm', resource: t, policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation.id }).allowed)) {
          sendJson(res, 403, { error: 'Access denied to linked task on secondary contact', code: 'OWNERSHIP_REQUIRED' });
          return true;
        }
      }

      const merged = [];
      for (const mergeId of mergeIds) {
        if (mergeId === primaryId) continue;
        const idx = contacts.findIndex(c => c.id === mergeId && c.agencyId === agency.id && c.locationId === activeLocation.id);
        const dup = idx >= 0 ? contacts[idx] : null;

        if (dup) {
          for (const field of ['lastName', 'email', 'phone', 'company', 'source', 'notes']) {
            if (!primary[field] && dup[field]) primary[field] = dup[field];
          }
          primary.tags = Array.from(new Set([...(primary.tags || []), ...(dup.tags || [])]));
        }

        // Re-link related records
        for (const opp of (state.records.opportunities || [])) {
          if (opp.contactId === mergeId) opp.contactId = primaryId;
        }
        for (const task of (state.records.tasks || [])) {
          if (task.contactId === mergeId) task.contactId = primaryId;
        }
        for (const note of (state.records.notes || [])) {
          if (note.contactId === mergeId) note.contactId = primaryId;
        }

        if (idx >= 0) contacts.splice(idx, 1);
        merged.push(mergeId);
      }

      primary.updatedAt = new Date().toISOString();
      await saveState();
      auditLog('crm.contacts.merge', actor, { primaryId, mergedIds: merged });
      sendJson(res, 200, { success: true, primaryId, mergedCount: merged.length, mergedIds: merged });
      return true;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 5. Contact Activity Timeline: GET /api/crm/contacts/:id/timeline
  // ─────────────────────────────────────────────────────────────────────────
  const timelineMatch = pathname.match(/^\/api\/crm\/contacts\/([a-zA-Z0-9_-]+)\/timeline$/);
  if (method === 'GET' && timelineMatch) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:read')) return true;
    const contactId = timelineMatch[1];
    const policyCtx = await loadPolicyContext();

    if (pgPool) {
      const contact = await runInTenantTx(pgPool, tenantCtx, async (tx) => contactsRepo.getById(tx, contactId));
      if (!contact) {
        sendJson(res, 404, { error: 'Contact not found' });
        return true;
      }
      const access = checkRecordAccess('contacts:read', contact, policyCtx);
      if (!access.allowed) {
        sendJson(res, 403, { error: 'Access denied to this contact timeline', code: access.reasonCode });
        return true;
      }
      const timelineData = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        return contactsRepo.getTimeline(tx, contactId);
      });
      if (!timelineData) {
        sendJson(res, 404, { error: 'Contact not found' });
        return true;
      }
      sendJson(res, 200, timelineData);
      return true;
    } else {
      const contact = (state.records.contacts || []).find(
        c => c.id === contactId && c.agencyId === agency.id && c.locationId === activeLocation.id
      );
      if (!contact) {
        sendJson(res, 404, { error: 'Contact not found' });
        return true;
      }
      const access = checkRecordAccess('contacts:read', contact, policyCtx);
      if (!access.allowed) {
        sendJson(res, 403, { error: 'Access denied to this contact timeline', code: access.reasonCode });
        return true;
      }

      const timeline = [];
      timeline.push({ type: 'contact_created', date: contact.createdAt, detail: `Contact created from ${contact.source || 'manual'}` });

      for (const opp of (state.records.opportunities || [])) {
        if (opp.contactId === contactId) {
          timeline.push({ type: 'opportunity', date: opp.createdAt, detail: `Opportunity: ${opp.name} (${opp.stage || 'open'})`, recordId: opp.id });
        }
      }
      for (const task of (state.records.tasks || [])) {
        if (task.contactId === contactId) {
          timeline.push({ type: 'task', date: task.createdAt, detail: `Task: ${task.title} (${task.status})`, recordId: task.id });
        }
      }

      for (const opp of (state.records.opportunities || [])) {
        if (opp.contactId !== contactId) continue;
        const evidence = Array.isArray(opp.customValues?._operzaStageTransitionEvidence)
          ? opp.customValues._operzaStageTransitionEvidence : [];
        for (const transition of evidence) {
          timeline.push({
            type: 'opportunity_stage_transition',
            date: transition.completedAt || opp.updatedAt || opp.createdAt,
            detail: `Deal moved to ${transition.toStageId || 'another stage'}`,
            recordId: opp.id,
            metadata: { fromStageId: transition.fromStageId || null, toStageId: transition.toStageId || null, completedChecklistIds: transition.completedChecklistIds || [] }
          });
        }
      }

      for (const conversation of (state.records.conversations || [])) {
        if (conversation.contactId !== contactId || conversation.agencyId !== agency.id || conversation.locationId !== activeLocation.id) continue;
        timeline.push({
          type: 'conversation',
          date: conversation.lastMessageAt || conversation.updatedAt || conversation.createdAt,
          detail: `Conversation: ${conversation.subject || conversation.channel} (${conversation.status || 'open'})`,
          recordId: conversation.id,
          metadata: { channel: conversation.channel }
        });
        for (const message of (conversation.messages || [])) {
          timeline.push({
            type: 'message',
            date: message.timestamp || message.createdAt,
            detail: `${message.direction === 'inbound' || message.direction === 'in' ? 'Received' : 'Sent'} ${message.channel || conversation.channel} message: ${String(message.text || message.body || '').slice(0, 140)}`,
            recordId: message.id,
            metadata: { conversationId: conversation.id, channel: message.channel || conversation.channel, direction: message.direction }
          });
        }
      }

      for (const message of (state.records.messages || [])) {
        if (message.contactId !== contactId || message.agencyId !== agency.id || message.locationId !== activeLocation.id) continue;
        timeline.push({
          type: 'message',
          date: message.createdAt,
          detail: `${message.direction === 'inbound' ? 'Received' : 'Sent'} ${message.channel || 'message'}: ${String(message.body || '').slice(0, 140)}`,
          recordId: message.id,
          metadata: { conversationId: message.conversationId || null, deliveryStatus: message.deliveryStatus || null }
        });
      }

      for (const appointment of (state.records.appointments || [])) {
        if (appointment.contactId === contactId && appointment.agencyId === agency.id && appointment.locationId === activeLocation.id) {
          timeline.push({
            type: 'appointment',
            date: appointment.createdAt || appointment.startsAt,
            detail: `Appointment: ${appointment.title || appointment.calendar || 'Meeting'} (${appointment.status || 'confirmed'})`,
            recordId: appointment.id,
            metadata: { startsAt: appointment.startsAt || null }
          });
        }
      }

      for (const event of (state.records.salesCadenceEvents || [])) {
        if (event.contactId !== contactId || event.agencyId !== agency.id || event.locationId !== activeLocation.id) continue;
        const detail = event.type === 'enrolled'
          ? `Enrolled in cadence: ${event.details?.cadenceName || 'Sales cadence'}`
          : event.type === 'step_task_created'
            ? `Cadence task created: ${event.details?.stepId || 'Follow-up'}`
            : event.type === 'step_completed'
              ? `Cadence step completed: ${event.details?.stepId || 'Follow-up'}`
              : event.type === 'stopped'
                ? `Cadence stopped: ${event.details?.reason || 'exit condition'}`
                : `Cadence ${String(event.type || 'updated').replace(/_/g, ' ')}`;
        timeline.push({
          type: 'cadence',
          date: event.date || event.occurredAt,
          detail,
          recordId: event.enrollmentId,
          metadata: { cadenceId: event.cadenceId, eventType: event.type, ...(event.details || {}) }
        });
      }

      for (const link of (state.records.integrationContactLinks || [])) {
        if (link.localRecordId !== contactId || link.agencyId !== agency.id || link.locationId !== activeLocation.id) continue;
        timeline.push({
          type: 'integration',
          date: link.lastSyncedAt || link.updatedAt,
          detail: `Synced to external ${link.externalRecordType || 'CRM record'} (${link.syncStatus || 'synced'})`,
          recordId: link.externalRecordId,
          metadata: { connectionId: link.connectionId, externalRecordId: link.externalRecordId, direction: link.syncDirection }
        });
      }

      for (const run of [...(state.records.workflowExecutions || []), ...(state.records.workflowRuns || [])]) {
        const context = run.triggerContext || run.trigger_context || {};
        const runContactId = context.contactId || context.contact?.id || context.contact?.contactId;
        if (runContactId !== contactId || run.agencyId !== agency.id || run.locationId !== activeLocation.id) continue;
        timeline.push({
          type: 'workflow',
          date: run.updatedAt || run.createdAt,
          detail: `Workflow: ${run.workflowName || run.workflow_name || run.name || 'Execution'} (${run.status || 'unknown'})`,
          recordId: run.id,
          metadata: { status: run.status, correlationId: run.correlationId || run.correlation_id || null }
        });
      }
      for (const note of (state.records.notes || [])) {
        if (note.contactId === contactId) {
          timeline.push({ type: 'note', date: note.createdAt, detail: `Note: ${(note.text || '').slice(0, 100)}`, recordId: note.id });
        }
      }
      for (const entry of (state.audit || [])) {
        if (entry.details && (entry.details.contactId === contactId || entry.details.id === contactId)) {
          timeline.push({ type: 'audit', date: entry.timestamp, detail: entry.action });
        }
      }

      timeline.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
      sendJson(res, 200, {
        contactId,
        name: `${contact.firstName} ${contact.lastName}`.trim(),
        timeline,
        events: timeline
      });
      return true;
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 6. Client Portal Access Toggle: PUT /api/crm/contacts/:id/portal-access
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'PUT' && pathname.startsWith('/api/crm/contacts/') && pathname.endsWith('/portal-access')) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:write')) return true;
    const contactId = pathname.replace('/api/crm/contacts/', '').replace('/portal-access', '').trim();
    const body = await readBody(req);
    const granted = body.portalAccess !== undefined ? Boolean(body.portalAccess) : true;
    const policyCtx = await loadPolicyContext();

    if (pgPool) {
      const existing = await runInTenantTx(pgPool, tenantCtx, async (tx) => contactsRepo.getById(tx, contactId));
      if (!existing) return sendJson(res, 404, { error: 'Contact not found' });
      const access = checkRecordAccess('contacts:write', existing, policyCtx);
      if (!access.allowed) {
        return sendJson(res, 403, { error: 'Access denied to update portal access', code: access.reasonCode });
      }
      const updated = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        return contactsRepo.update(tx, contactId, { portalAccess: granted });
      });

      if (!updated) {
        return sendJson(res, 404, { error: 'Contact not found' });
      }

      broadcast('contact.portalAccess.updated', { contactId, portalAccess: granted });
      auditLog('contact.portal_access', actor, { contactId, granted });
      return sendJson(res, 200, { success: true, contactId, portalAccess: granted });
    } else {
      state.records.contacts = state.records.contacts || [];
      const contact = state.records.contacts.find(c => c.id === contactId && c.agencyId === agency.id);
      if (!contact) {
        return sendJson(res, 404, { error: 'Contact not found' });
      }
      const access = checkRecordAccess('contacts:write', contact, policyCtx);
      if (!access.allowed) {
        return sendJson(res, 403, { error: 'Access denied to update portal access', code: access.reasonCode });
      }

      contact.portalAccess = granted;
      await saveState();
      broadcast('contact.portalAccess.updated', { contactId: contact.id, portalAccess: granted });
      auditLog('contact.portal_access', actor, { contactId: contact.id, granted });
      return sendJson(res, 200, { success: true, contactId: contact.id, portalAccess: granted });
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 7. Contacts Collection List: GET /api/crm/contacts
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'GET' && pathname === '/api/crm/contacts') {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:read')) return true;
    const policyCtx = await loadPolicyContext();
    const filterFn = rec => checkRecordAccess('contacts:read', rec, policyCtx).allowed;
    let result = null;

    if (pgPool) {
      result = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        return contactsRepo.list(tx, {
          search: queryUrl.searchParams.get('search') || queryUrl.searchParams.get('q'),
          tag: queryUrl.searchParams.get('tag'),
          status: queryUrl.searchParams.get('status'),
          sort: queryUrl.searchParams.get('sort') || 'createdAt',
          order: queryUrl.searchParams.get('order') || 'desc',
          page: queryUrl.searchParams.get('page'),
          limit: queryUrl.searchParams.get('limit'),
          filterFn
        });
      });
    } else {
      state.records.contacts = state.records.contacts || [];
      let filtered = state.records.contacts.filter(
        r => r.agencyId === agency.id && (!r.locationId || !activeLocation || r.locationId === activeLocation.id)
      ).filter(filterFn);

      const search = queryUrl.searchParams.get('search') || queryUrl.searchParams.get('q');
      if (search) {
        const q = search.toLowerCase();
        filtered = filtered.filter(r =>
          [r.firstName, r.lastName, r.email, r.phone, r.company, ...(r.tags || [])]
            .some(v => String(v || '').toLowerCase().includes(q))
        );
      }

      const tagFilter = queryUrl.searchParams.get('tag');
      if (tagFilter) {
        filtered = filtered.filter(r => Array.isArray(r.tags) && r.tags.some(t => t.toLowerCase() === tagFilter.toLowerCase()));
      }

      const statusFilter = queryUrl.searchParams.get('status');
      if (statusFilter) {
        filtered = filtered.filter(r => r.status && r.status.toLowerCase() === statusFilter.toLowerCase());
      }

      const sortField = queryUrl.searchParams.get('sort') || 'createdAt';
      const sortOrder = queryUrl.searchParams.get('order') || 'desc';
      filtered.sort((a, b) => {
        const aVal = a[sortField] ?? '';
        const bVal = b[sortField] ?? '';
        if (typeof aVal === 'number' && typeof bVal === 'number') {
          return sortOrder === 'asc' ? aVal - bVal : bVal - aVal;
        }
        const cmp = String(aVal).localeCompare(String(bVal));
        return sortOrder === 'asc' ? cmp : -cmp;
      });

      const total = filtered.length;
      const page = Math.max(1, Number(queryUrl.searchParams.get('page')) || 1);
      const limit = Math.min(200, Math.max(1, Number(queryUrl.searchParams.get('limit')) || 25));
      const startIdx = (page - 1) * limit;
      const pageData = filtered.slice(startIdx, startIdx + limit);
      const totalPages = Math.ceil(total / limit);

      result = {
        data: pageData,
        pagination: { page, limit, total, totalPages, hasMore: page < totalPages }
      };
    }

    return sendJson(res, 200, {
      data: result.data,
      pagination: result.pagination,
      length: result.data.length
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 8. Contact Single Record: GET /api/crm/contacts/:id
  // ─────────────────────────────────────────────────────────────────────────
  const singleContactMatch = pathname.match(/^\/api\/crm\/contacts\/([a-zA-Z0-9_-]+)$/);
  if (method === 'GET' && singleContactMatch) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:read')) return true;
    const contactId = singleContactMatch[1];
    let contact = null;

    if (pgPool) {
      contact = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        return contactsRepo.getById(tx, contactId);
      });
    } else {
      state.records.contacts = state.records.contacts || [];
      contact = state.records.contacts.find(
        r => r.id === contactId && r.agencyId === agency.id && (!r.locationId || !activeLocation || r.locationId === activeLocation.id)
      );
    }

    if (!contact) {
      return sendJson(res, 404, { error: 'Record not found' });
    }
    const policyCtx = await loadPolicyContext();
    const access = checkRecordAccess('contacts:read', contact, policyCtx);
    if (!access.allowed) {
      return sendJson(res, 403, { error: 'Access denied to this contact record', code: access.reasonCode });
    }
    return sendJson(res, 200, contact);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 9. Contact Create: POST /api/crm/contacts
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'POST' && pathname === '/api/crm/contacts') {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:create')) return true;
    const body = await readBody(req);

    // Schema validation for required fields
    if (!body.firstName || (typeof body.firstName === 'string' && !body.firstName.trim())) {
      return sendJson(res, 400, { error: "Field 'firstName' is required for contacts" });
    }

    // Security: Prevent client from injecting or overriding tenant/owner context IDs
    const assignedId = (typeof body.id === 'string' && body.id.trim()) ? body.id.trim() : randomUUID();
    const actorUserId = actor?.user?.id || actor?.keyId || 'system';
    delete body.id;
    delete body.agencyId;
    delete body.locationId;
    delete body.createdBy;
    const policyCtx = await loadPolicyContext();
    const scopeCheck = evaluateDataAccess({ actor: policyActor, permission: 'contacts:create', module: 'crm', policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation?.id });
    if (scopeCheck.effectiveScope !== 'agency') {
      delete body.ownerUserId;
    }

    let newRecord = null;
    if (pgPool) {
      newRecord = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        return contactsRepo.create(tx, { ...body, id: assignedId, ownerUserId: body.ownerUserId || actorUserId, createdBy: actorUserId });
      });
    } else {
      newRecord = {
        ...body,
        id: assignedId,
        agencyId: agency.id,
        locationId: activeLocation.id,
        ownerUserId: body.ownerUserId || actorUserId,
        createdBy: actorUserId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      state.records.contacts = state.records.contacts || [];
      const existingIdx = state.records.contacts.findIndex(r => r.id === assignedId);
      if (existingIdx >= 0) {
        state.records.contacts[existingIdx] = newRecord;
      } else {
        state.records.contacts.push(newRecord);
      }
      await saveState();
    }

    if (typeof syncRelationalWrite === 'function') {
      await syncRelationalWrite('contacts', 'create', newRecord, agency.id).catch(() => {});
    }

    auditLog('crm.contacts.created', actor, { id: newRecord.id });
    broadcast('crm.contacts.created', { id: newRecord.id, ...newRecord });

    // Workflow trigger
    if (typeof triggerWorkflowExecution === 'function') {
      triggerWorkflowExecution({
        agencyId: agency.id,
        locationId: activeLocation.id,
        triggerType: 'tag',
        triggerContext: { contact: newRecord }
      }).catch(console.error);
    }

    // Zapier webhook event
    if (typeof dispatchZapierEvent === 'function') {
      dispatchZapierEvent({
        zapierRepository,
        state,
        agencyId: agency.id,
        locationId: activeLocation.id,
        event: 'contact.created',
        data: newRecord
      }).catch(console.error);
    }

    return sendJson(res, 201, newRecord);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 10. Contact Update: PUT /api/crm/contacts/:id
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'PUT' && singleContactMatch) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:write')) return true;
    const contactId = singleContactMatch[1];
    const body = await readBody(req);

    // Security: Strip tenant injection and ID mutation
    delete body.id;
    delete body.agencyId;
    delete body.locationId;
    delete body.createdAt;
    delete body.createdBy;
    const policyCtx = await loadPolicyContext();
    const putScope = evaluateDataAccess({ actor: policyActor, permission: 'contacts:write', module: 'crm', policies: policyCtx.policies, teamIds: policyCtx.teamIds, locationId: activeLocation?.id });
    if (putScope.effectiveScope !== 'agency') {
      delete body.ownerUserId;
    }

    let updated = null;
    let previousRecord = null;

    if (pgPool) {
      previousRecord = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        return contactsRepo.getById(tx, contactId);
      });
      if (!previousRecord) {
        return sendJson(res, 404, { error: 'Record not found' });
      }
      const access = checkRecordAccess('contacts:write', previousRecord, policyCtx);
      if (!access.allowed) {
        return sendJson(res, 403, { error: 'Access denied to update this contact', code: access.reasonCode });
      }

      updated = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        return contactsRepo.update(tx, contactId, body);
      });
    } else {
      state.records.contacts = state.records.contacts || [];
      const index = state.records.contacts.findIndex(
        r => r.id === contactId && r.agencyId === agency.id && (!r.locationId || !activeLocation || r.locationId === activeLocation.id)
      );
      if (index === -1) {
        return sendJson(res, 404, { error: 'Record not found' });
      }
      const access = checkRecordAccess('contacts:write', state.records.contacts[index], policyCtx);
      if (!access.allowed) {
        return sendJson(res, 403, { error: 'Access denied to update this contact', code: access.reasonCode });
      }

      previousRecord = { ...state.records.contacts[index] };
      updated = {
        ...state.records.contacts[index],
        ...body,
        id: contactId,
        agencyId: agency.id,
        locationId: activeLocation.id,
        updatedAt: new Date().toISOString()
      };
      state.records.contacts[index] = updated;
      await saveState();
    }

    if (!updated) {
      return sendJson(res, 404, { error: 'Record not found' });
    }

    if (typeof syncRelationalWrite === 'function') {
      await syncRelationalWrite('contacts', 'update', updated, agency.id).catch(() => {});
    }

    auditLog('crm.contacts.updated', actor, { id: contactId });
    broadcast('crm.contacts.updated', { id: contactId, ...updated });

    // Workflow trigger
    if (typeof triggerWorkflowExecution === 'function') {
      triggerWorkflowExecution({
        agencyId: agency.id,
        locationId: activeLocation.id,
        triggerType: 'contact_updated',
        triggerContext: { contact: updated, previous: previousRecord }
      }).catch(console.error);
    }

    // Zapier webhook event
    if (typeof dispatchZapierEvent === 'function') {
      dispatchZapierEvent({
        zapierRepository,
        state,
        agencyId: agency.id,
        locationId: activeLocation.id,
        event: 'contact.updated',
        data: updated
      }).catch(console.error);
    }

    return sendJson(res, 200, updated);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 11. Contact Delete: DELETE /api/crm/contacts/:id
  // ─────────────────────────────────────────────────────────────────────────
  if (method === 'DELETE' && singleContactMatch) {
    if (!requireTenantContext()) return true;
    if (!requirePerm('contacts:archive')) return true;
    const contactId = singleContactMatch[1];
    const policyCtx = await loadPolicyContext();
    let deleted = null;

    if (pgPool) {
      const existing = await runInTenantTx(pgPool, tenantCtx, async (tx) => contactsRepo.getById(tx, contactId));
      if (!existing) return sendJson(res, 404, { error: 'Record not found' });
      const access = checkRecordAccess('contacts:archive', existing, policyCtx);
      if (!access.allowed) return sendJson(res, 403, { error: 'Access denied to delete this contact', code: access.reasonCode });
      deleted = await runInTenantTx(pgPool, tenantCtx, async (tx) => {
        await contactsRepo.delete(tx, contactId);
        return existing;
      });
    } else {
      state.records.contacts = state.records.contacts || [];
      const index = state.records.contacts.findIndex(
        r => r.id === contactId && r.agencyId === agency.id && (!r.locationId || !activeLocation || r.locationId === activeLocation.id)
      );
      if (index >= 0) {
        const access = checkRecordAccess('contacts:archive', state.records.contacts[index], policyCtx);
        if (!access.allowed) return sendJson(res, 403, { error: 'Access denied to delete this contact', code: access.reasonCode });
        deleted = state.records.contacts.splice(index, 1)[0];
        await saveState();
      }
    }

    if (!deleted) {
      return sendJson(res, 404, { error: 'Record not found' });
    }

    if (typeof syncRelationalWrite === 'function') {
      await syncRelationalWrite('contacts', 'delete', deleted, agency.id).catch(() => {});
    }

    auditLog('crm.contacts.deleted', actor, { id: contactId });
    broadcast('crm.contacts.deleted', { id: contactId });
    return sendJson(res, 200, { success: true, deleted });
  }

  return false;
}
