/**
 * ============================================================================
 * Operza Contacts Repository — Domain Boundary
 * ============================================================================
 * Encapsulates all contact aggregate persistence logic strictly through
 * TenantTx instances, enforcing multi-tenant PostgreSQL Row Level Security (RLS).
 */

import { randomUUID } from 'node:crypto';

/**
 * Normalizes a database row from location_records into a clean Contact entity.
 *
 * @param {any} row
 * @returns {any}
 */
function isoTimeline(value) { return value?.toISOString?.() || value || null; }

function normalizeContactRow(row) {
  if (!row) return null;
  const body = (typeof row.body === 'string') ? JSON.parse(row.body) : (row.body || {});
  return {
    ...body,
    id: row.id,
    agencyId: row.agency_id || row.agencyId,
    locationId: row.location_id || row.locationId,
    createdAt: row.created_at?.toISOString?.() || row.created_at || body.createdAt,
    updatedAt: row.updated_at?.toISOString?.() || row.updated_at || body.updatedAt
  };
}

/**
 * Creates an instance of ContactsRepository.
 *
 * @returns {any}
 */
export function createContactsRepository() {
  const COLLECTION = 'contacts';

  return {
    /**
     * Creates a new contact within the tenant transaction.
     *
     * @param {import('./tenant-tx.mjs').TenantTx} tx
     * @param {any} data
     * @returns {Promise<any>}
     */
    async create(tx, data) {
      const assignedId = (typeof data?.id === 'string' && data.id.trim()) ? data.id.trim() : randomUUID();
      const now = new Date().toISOString();

      // Defensive copy & strip forbidden tenant ID injection
      const payload = { ...data };
      delete payload.id;
      delete payload.agencyId;
      delete payload.locationId;

      const contactEntity = {
        firstName: payload.firstName || '',
        lastName: payload.lastName || '',
        email: payload.email || '',
        phone: payload.phone || '',
        company: payload.company || '',
        source: payload.source || 'manual',
        tags: Array.isArray(payload.tags) ? payload.tags : [],
        status: payload.status || 'lead',
        leadScore: Number(payload.leadScore) || 0,
        notes: payload.notes || '',
        customFields: payload.customFields || {},
        portalAccess: Boolean(payload.portalAccess),
        ...payload,
        id: assignedId,
        agencyId: tx.agencyId,
        locationId: tx.locationId,
        createdAt: payload.createdAt || now,
        updatedAt: now
      };

      const res = await tx.query(`
        INSERT INTO location_records (id, agency_id, location_id, collection, body, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
        ON CONFLICT (agency_id, location_id, collection, id) DO UPDATE SET
          body = EXCLUDED.body,
          updated_at = EXCLUDED.updated_at
        RETURNING id, agency_id, location_id, body, created_at, updated_at
      `, [
        assignedId,
        tx.agencyId,
        tx.locationId,
        COLLECTION,
        JSON.stringify(contactEntity),
        contactEntity.createdAt,
        contactEntity.updatedAt
      ]);

      const insertedRow = res.rows?.[0];
      return insertedRow ? normalizeContactRow(insertedRow) : contactEntity;
    },

    /**
     * Retrieves a contact by ID strictly within the tenant transaction context.
     *
     * @param {import('./tenant-tx.mjs').TenantTx} tx
     * @param {string} id
     * @returns {Promise<any|null>}
     */
    async getById(tx, id) {
      if (!id || typeof id !== 'string') return null;

      const res = await tx.query(`
        SELECT id, agency_id, location_id, body, created_at, updated_at
        FROM location_records
        WHERE agency_id = $1 AND location_id = $2 AND id = $3 AND collection = $4
      `, [tx.agencyId, tx.locationId, id.trim(), COLLECTION]);

      if (!res.rows || res.rows.length === 0) return null;
      return normalizeContactRow(res.rows[0]);
    },

    /**
     * Lists contacts with search, tag/status filters, sorting, and pagination.
     *
     * @param {import('./tenant-tx.mjs').TenantTx} tx
     * @param {any} [options]
     * @returns {Promise<{ data: any[], pagination: any }>}
     */
    async list(tx, options = {}) {
      const res = await tx.query(`
        SELECT id, agency_id, location_id, body, created_at, updated_at
        FROM location_records
        WHERE agency_id = $1 AND location_id = $2 AND collection = $3
        ORDER BY updated_at DESC
      `, [tx.agencyId, tx.locationId, COLLECTION]);

      let items = (res.rows || []).map(normalizeContactRow);

      // Search across all text fields
      const search = options.search || options.q;
      if (search) {
        const q = String(search).toLowerCase();
        items = items.filter(c =>
          [c.firstName, c.lastName, c.email, c.phone, c.company, ...(c.tags || [])]
            .some(val => String(val || '').toLowerCase().includes(q))
        );
      }

      // Filter by tag
      if (options.tag) {
        const targetTag = String(options.tag).toLowerCase();
        items = items.filter(c =>
          Array.isArray(c.tags) && c.tags.some(t => String(t).toLowerCase() === targetTag)
        );
      }

      // Filter by status
      if (options.status) {
        const targetStatus = String(options.status).toLowerCase();
        items = items.filter(c =>
          c.status && String(c.status).toLowerCase() === targetStatus
        );
      }

      // Apply zero-trust ownership/access filter BEFORE sorting, counting, and pagination
      if (typeof options.filterFn === 'function') {
        items = items.filter(options.filterFn);
      }

      // Sorting with explicit allowlist
      const ALLOWED_SORT_FIELDS = ['createdAt', 'updatedAt', 'firstName', 'lastName', 'email', 'phone', 'company', 'status', 'leadScore'];
      const sortField = ALLOWED_SORT_FIELDS.includes(options.sort) ? options.sort : 'createdAt';
      const sortOrder = options.order === 'asc' ? 'asc' : 'desc';
      items.sort((a, b) => {
        const aVal = a[sortField] ?? '';
        const bVal = b[sortField] ?? '';
        if (typeof aVal === 'number' && typeof bVal === 'number') {
          return sortOrder === 'asc' ? aVal - bVal : bVal - aVal;
        }
        const cmp = String(aVal).localeCompare(String(bVal));
        return sortOrder === 'asc' ? cmp : -cmp;
      });

      const total = items.length;
      const maxCap = Math.min(1000, Math.max(200, Number(options.maxLimit) || 200));
      const page = Math.max(1, Number(options.page) || 1);
      const limit = Math.min(maxCap, Math.max(1, Number(options.limit) || 25));
      const startIdx = (page - 1) * limit;
      const pageData = items.slice(startIdx, startIdx + limit);
      const totalPages = Math.ceil(total / limit);

      return {
        data: pageData,
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasMore: page < totalPages
        }
      };
    },

    /**
     * Updates an existing contact within the tenant transaction.
     *
     * @param {import('./tenant-tx.mjs').TenantTx} tx
     * @param {string} id
     * @param {any} patch
     * @returns {Promise<any|null>}
     */
    async update(tx, id, patch) {
      const existing = await this.getById(tx, id);
      if (!existing) return null;

      const payload = { ...patch };
      delete payload.id;
      delete payload.agencyId;
      delete payload.locationId;
      delete payload.createdAt;

      const updatedEntity = {
        ...existing,
        ...payload,
        id: existing.id,
        agencyId: tx.agencyId,
        locationId: tx.locationId,
        updatedAt: new Date().toISOString()
      };

      const res = await tx.query(`
        UPDATE location_records
        SET body = $1::jsonb, updated_at = $2
        WHERE id = $3 AND agency_id = $4 AND location_id = $5 AND collection = $6
        RETURNING id, agency_id, location_id, body, created_at, updated_at
      `, [
        JSON.stringify(updatedEntity),
        updatedEntity.updatedAt,
        existing.id,
        tx.agencyId,
        tx.locationId,
        COLLECTION
      ]);

      const updatedRow = res.rows?.[0];
      return updatedRow ? normalizeContactRow(updatedRow) : updatedEntity;
    },

    /**
     * Deletes a contact by ID within the tenant transaction.
     *
     * @param {import('./tenant-tx.mjs').TenantTx} tx
     * @param {string} id
     * @returns {Promise<boolean>}
     */
    async delete(tx, id) {
      if (!id || typeof id !== 'string') return false;

      const res = await tx.query(`
        DELETE FROM location_records
        WHERE id = $1 AND agency_id = $2 AND location_id = $3 AND collection = $4
      `, [id.trim(), tx.agencyId, tx.locationId, COLLECTION]);

      return Boolean(res.rowCount && res.rowCount > 0);
    },

    /**
     * Bulk tags a list of contacts.
     *
     * @param {import('./tenant-tx.mjs').TenantTx} tx
     * @param {{ contactIds: string[], tag: string }} params
     * @returns {Promise<number>}
     */
    async bulkTag(tx, { contactIds, tag }) {
      if (!Array.isArray(contactIds) || !tag) return 0;
      let count = 0;
      for (const id of contactIds) {
        const contact = await this.getById(tx, id);
        if (contact) {
          const currentTags = Array.isArray(contact.tags) ? contact.tags : [];
          if (!currentTags.includes(tag)) {
            await this.update(tx, id, { tags: [...currentTags, tag] });
            count++;
          }
        }
      }
      return count;
    },

    /**
     * Atomically merges secondary contacts into a primary contact within the tenant transaction.
     * Re-links related opportunities, tasks, and notes, deletes merged duplicates,
     * and updates the primary contact.
     *
     * @param {import('./tenant-tx.mjs').TenantTx} tx
     * @param {{ primaryId: string, mergeIds: string[] }} params
     * @returns {Promise<{ success: boolean, primaryId: string, mergedCount: number, mergedIds: string[], contact: any }>}
     */
    async merge(tx, { primaryId, mergeIds }) {
      if (!primaryId || typeof primaryId !== 'string') {
        throw Object.assign(new TypeError('primaryId is required for contact merge'), { code: 'INVALID_MERGE_PRIMARY' });
      }
      if (!Array.isArray(mergeIds) || mergeIds.length === 0) {
        throw Object.assign(new TypeError('mergeIds array is required for contact merge'), { code: 'INVALID_MERGE_LIST' });
      }

      const primary = await this.getById(tx, primaryId);
      if (!primary) {
        throw Object.assign(new Error(`Primary contact ${primaryId} not found`), { code: 'CONTACT_NOT_FOUND' });
      }

      const merged = [];
      const mergedFields = { ...primary };

      for (const mergeId of mergeIds) {
        if (!mergeId || mergeId === primaryId) continue;
        const dup = await this.getById(tx, mergeId);
        if (!dup) {
          throw Object.assign(new Error(`Secondary contact ${mergeId} not found in active tenant`), {
            code: 'SECONDARY_CONTACT_NOT_FOUND'
          });
        }

        // Merge missing fields from duplicate into primary
        for (const field of ['lastName', 'email', 'phone', 'company', 'source', 'notes']) {
          if (!mergedFields[field] && dup[field]) {
            mergedFields[field] = dup[field];
          }
        }
        // Union custom fields
        if (dup.customFields && typeof dup.customFields === 'object') {
          mergedFields.customFields = {
            ...dup.customFields,
            ...(mergedFields.customFields || {})
          };
        }
        // Union tags
        mergedFields.tags = Array.from(new Set([...(mergedFields.tags || []), ...(dup.tags || [])]));

        // Re-link opportunities table
        await tx.query(`
          UPDATE opportunities
          SET contact_id = $1
          WHERE contact_id = $2 AND agency_id = $3 AND location_id = $4
        `, [primaryId, mergeId, tx.agencyId, tx.locationId]).catch(() => {});

        // Re-link related records in location_records (tasks, notes, opportunities)
        await tx.query(`
          UPDATE location_records
          SET body = jsonb_set(body, '{contactId}', to_jsonb($1::text)),
              updated_at = now()
          WHERE agency_id = $3 AND location_id = $4 AND collection IN ('tasks', 'notes', 'opportunities')
            AND body->>'contactId' = $2
        `, [primaryId, mergeId, tx.agencyId, tx.locationId]).catch(() => {});

        // Delete duplicate contact record
        await this.delete(tx, mergeId);
        merged.push(mergeId);
      }

      mergedFields.updatedAt = new Date().toISOString();
      const updatedPrimary = await this.update(tx, primaryId, mergedFields);

      return {
        success: true,
        primaryId,
        mergedCount: merged.length,
        mergedIds: merged,
        contact: updatedPrimary
      };
    },

    /**
     * Retrieves the contact activity timeline aggregating contact creation,
     * opportunities, tasks, notes, and audit events.
     *
     * @param {import('./tenant-tx.mjs').TenantTx} tx
     * @param {string} contactId
     * @returns {Promise<{ contactId: string, name: string, timeline: any[], events: any[] }|null>}
     */
    async getTimeline(tx, contactId) {
      if (!contactId || typeof contactId !== 'string') return null;

      const contact = await this.getById(tx, contactId);
      if (!contact) return null;

      const events = [];

      // 1. Contact created event
      events.push({
        type: 'contact_created',
        date: contact.createdAt,
        detail: `Contact created from ${contact.source || 'manual'}`
      });

      // 2. Opportunities (from opportunities table)
      const oppRes = await tx.query(`
        SELECT id, name, status, stage_id, custom_values, created_at, updated_at
        FROM opportunities
        WHERE contact_id = $1 AND agency_id = $2 AND location_id = $3
      `, [contactId, tx.agencyId, tx.locationId]).catch(() => ({ rows: [] }));

      for (const opp of (oppRes.rows || [])) {
        events.push({
          type: 'opportunity',
          date: opp.created_at?.toISOString?.() || opp.created_at,
          detail: `Opportunity: ${opp.name} (${opp.status || 'open'})`,
          recordId: opp.id
        });
        const values = typeof opp.custom_values === 'string' ? (() => { try { return JSON.parse(opp.custom_values); } catch { return {}; } })() : (opp.custom_values || {});
        const transitions = Array.isArray(values._operzaStageTransitionEvidence) ? values._operzaStageTransitionEvidence : [];
        for (const transition of transitions) {
          events.push({
            type: 'opportunity_stage_transition',
            date: transition.completedAt || opp.updated_at || opp.created_at,
            detail: `Deal moved to ${transition.toStageId || 'another stage'}`,
            recordId: opp.id,
            actorId: transition.actorId || null,
            metadata: { fromStageId: transition.fromStageId || null, toStageId: transition.toStageId || null, completedChecklistIds: transition.completedChecklistIds || [] }
          });
        }
      }

      const normalizedTasks = await tx.query(`
        SELECT id, title, status, due_date, completed_at, created_at, updated_at,
               cadence_enrollment_id, cadence_step_id
        FROM tasks
        WHERE agency_id = $1 AND location_id = $2 AND contact_id = $3
        ORDER BY created_at DESC LIMIT 200
      `, [tx.agencyId, tx.locationId, contactId]).catch(() => ({ rows: [] }));
      for (const task of (normalizedTasks.rows || [])) {
        events.push({
          type: 'task',
          date: task.completed_at || task.updated_at || task.created_at,
          detail: `Task: ${task.title || 'Untitled'} (${task.status || 'pending'})`,
          recordId: task.id,
          metadata: { dueDate: isoTimeline(task.due_date), cadenceEnrollmentId: task.cadence_enrollment_id || null, cadenceStepId: task.cadence_step_id || null }
        });
      }

      // 3. Related items from location_records (tasks, notes)
      const locRecRes = await tx.query(`
        SELECT id, collection, body, created_at
        FROM location_records
        WHERE collection IN ('tasks', 'notes')
          AND agency_id = $2 AND location_id = $3
          AND body->>'contactId' = $1
      `, [contactId, tx.agencyId, tx.locationId]).catch(() => ({ rows: [] }));

      for (const row of (locRecRes.rows || [])) {
        const body = (typeof row.body === 'string') ? JSON.parse(row.body) : (row.body || {});
        if (row.collection === 'tasks') {
          events.push({
            type: 'task',
            date: row.created_at?.toISOString?.() || row.created_at || body.createdAt,
            detail: `Task: ${body.title || 'Untitled'} (${body.status || 'pending'})`,
            recordId: row.id
          });
        } else if (row.collection === 'notes') {
          events.push({
            type: 'note',
            date: row.created_at?.toISOString?.() || row.created_at || body.createdAt,
            detail: `Note: ${(body.text || body.note || '').slice(0, 100)}`,
            recordId: row.id
          });
        }
      }

      const conversations = await tx.query(`
        SELECT id, channel, status, subject, last_message, last_message_at, created_at, updated_at
        FROM conversations
        WHERE agency_id=$1 AND location_id=$2 AND contact_id=$3
        ORDER BY updated_at DESC LIMIT 100
      `, [tx.agencyId, tx.locationId, contactId]).catch(() => ({ rows: [] }));
      for (const conversation of (conversations.rows || [])) {
        events.push({
          type: 'conversation',
          date: conversation.last_message_at || conversation.updated_at || conversation.created_at,
          detail: `Conversation: ${conversation.subject || conversation.channel} (${conversation.status})`,
          recordId: conversation.id,
          metadata: { channel: conversation.channel }
        });
      }

      const messages = await tx.query(`
        SELECT id, conversation_id, channel, direction, sender_type, sender_name,
               body, delivery_status, created_at
        FROM messages
        WHERE agency_id=$1 AND location_id=$2 AND contact_id=$3
        ORDER BY created_at DESC LIMIT 200
      `, [tx.agencyId, tx.locationId, contactId]).catch(() => ({ rows: [] }));
      for (const message of (messages.rows || [])) {
        events.push({
          type: 'message',
          date: message.created_at,
          detail: `${message.direction === 'inbound' ? 'Received' : 'Sent'} ${message.channel} message: ${String(message.body || '').slice(0, 140)}`,
          recordId: message.id,
          metadata: { conversationId: message.conversation_id, channel: message.channel, senderType: message.sender_type, senderName: message.sender_name, deliveryStatus: message.delivery_status }
        });
      }

      const appointments = await tx.query(`
        SELECT id, title, status, starts_at, created_at
        FROM appointments
        WHERE agency_id=$1 AND location_id=$2 AND contact_id=$3
        ORDER BY starts_at DESC LIMIT 100
      `, [tx.agencyId, tx.locationId, contactId]).catch(() => ({ rows: [] }));
      for (const appointment of (appointments.rows || [])) {
        events.push({
          type: 'appointment',
          date: appointment.created_at || appointment.starts_at,
          detail: `Appointment: ${appointment.title} (${appointment.status})`,
          recordId: appointment.id,
          metadata: { startsAt: isoTimeline(appointment.starts_at) }
        });
      }

      const cadenceEvents = await tx.query(`
        SELECT id, cadence_id, enrollment_id, event_type, actor_id, details, occurred_at
        FROM sales_cadence_events
        WHERE agency_id=$1 AND location_id=$2 AND contact_id=$3
        ORDER BY occurred_at DESC LIMIT 200
      `, [tx.agencyId, tx.locationId, contactId]).catch(() => ({ rows: [] }));
      for (const event of (cadenceEvents.rows || [])) {
        const details = typeof event.details === 'string' ? (() => { try { return JSON.parse(event.details); } catch { return {}; } })() : (event.details || {});
        const detail = event.event_type === 'enrolled'
          ? `Enrolled in cadence: ${details.cadenceName || 'Sales cadence'}`
          : event.event_type === 'step_task_created'
            ? `Cadence task created: ${details.stepId || 'Follow-up'}`
            : event.event_type === 'step_completed'
              ? `Cadence step completed: ${details.stepId || 'Follow-up'}`
              : event.event_type === 'stopped'
                ? `Cadence stopped: ${details.reason || 'exit condition'}`
                : `Cadence ${event.event_type.replace(/_/g, ' ')}`;
        events.push({
          type: 'cadence',
          date: event.occurred_at,
          detail,
          recordId: event.enrollment_id,
          actorId: event.actor_id || null,
          metadata: { cadenceId: event.cadence_id, eventType: event.event_type, ...details }
        });
      }

      const integrationLinks = await tx.query(`
        SELECT id, connection_id, external_record_id, external_record_type,
               sync_status, sync_direction, last_synced_at
        FROM integration_contact_links
        WHERE agency_id=$1 AND location_id=$2 AND local_record_id=$3
        ORDER BY last_synced_at DESC LIMIT 50
      `, [tx.agencyId, tx.locationId, contactId]).catch(() => ({ rows: [] }));
      for (const link of (integrationLinks.rows || [])) {
        events.push({
          type: 'integration',
          date: link.last_synced_at,
          detail: `Synced to external ${link.external_record_type || 'CRM record'} (${link.sync_status})`,
          recordId: link.external_record_id,
          metadata: {
            connectionId: link.connection_id,
            externalRecordId: link.external_record_id,
            direction: link.sync_direction,
            syncStatus: link.sync_status
          }
        });
      }

      const workflowLogs = await tx.query(`
        SELECT id, execution_id, event_type, message, correlation_id, created_at
        FROM workflow_execution_logs
        WHERE agency_id=$1 AND location_id=$2
          AND (metadata_json->>'contactId'=$3 OR metadata_json #>> '{contact,id}'=$3)
        ORDER BY created_at DESC LIMIT 100
      `, [tx.agencyId, tx.locationId, contactId]).catch(() => ({ rows: [] }));
      for (const log of (workflowLogs.rows || [])) {
        events.push({
          type: 'workflow',
          date: log.created_at,
          detail: `Workflow: ${String(log.message || log.event_type || 'Execution activity').slice(0, 180)}`,
          recordId: log.execution_id,
          metadata: { eventType: log.event_type, correlationId: log.correlation_id }
        });
      }

      // Audit events from agency_audit_events
      const auditRes = await tx.query(`
        SELECT id, action, details, created_at
        FROM agency_audit_events
        WHERE agency_id = $1
          AND (location_id = $2 OR location_id IS NULL)
          AND (details->>'contactId' = $3 OR details->>'id' = $3)
      `, [tx.agencyId, tx.locationId, contactId]).catch(() => ({ rows: [] }));

      for (const a of (auditRes.rows || [])) {
        events.push({
          type: 'audit',
          date: a.created_at?.toISOString?.() || a.created_at,
          detail: a.action || 'Audit event'
        });
      }

      // Sort descending by date
      events.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

      return {
        contactId,
        name: `${contact.firstName || ''} ${contact.lastName || ''}`.trim(),
        timeline: events,
        events
      };
    }
  };
}
