import { randomUUID } from 'node:crypto';
import { normalizeSalesCadence, buildCadenceTaskPlan, getCadenceExitReason } from '../../platform-core/src/sales-cadences.mjs';
import { createTasksRepository } from './tasks-repository.mjs';

const tasksRepo = createTasksRepository();

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

function iso(value) {
  return value?.toISOString?.() || value || null;
}

function mapCadence(row) {
  if (!row) return null;
  const normalized = normalizeSalesCadence({
    name: row.name,
    description: row.description,
    status: row.status,
    steps: parseJson(row.steps, []),
    exitConditions: parseJson(row.exit_conditions, {})
  });
  return {
    id: row.id,
    agencyId: row.agency_id,
    locationId: row.location_id,
    ...normalized,
    createdBy: row.created_by || null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}

function mapEnrollment(row) {
  if (!row) return null;
  return {
    id: row.id,
    agencyId: row.agency_id,
    locationId: row.location_id,
    cadenceId: row.cadence_id,
    cadenceName: row.cadence_name || null,
    contactId: row.contact_id,
    opportunityId: row.opportunity_id || null,
    status: row.status,
    totalSteps: Number(row.total_steps),
    completedSteps: Number(row.completed_steps),
    startAt: iso(row.start_at),
    startedAt: iso(row.started_at),
    completedAt: iso(row.completed_at),
    stoppedAt: iso(row.stopped_at),
    stopReason: row.stop_reason || null,
    enrolledBy: row.enrolled_by || null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}

function mapEvent(row) {
  return {
    id: row.id,
    cadenceId: row.cadence_id,
    enrollmentId: row.enrollment_id,
    contactId: row.contact_id,
    opportunityId: row.opportunity_id || null,
    type: row.event_type,
    actorId: row.actor_id || null,
    details: parseJson(row.details, {}),
    date: iso(row.occurred_at),
    recordId: row.enrollment_id
  };
}

function scope(tx) {
  if (!tx?.agencyId || !tx?.locationId) throw new Error('SalesCadencesRepository requires a tenant transaction');
  return [tx.agencyId, tx.locationId];
}

export function createSalesCadencesRepository() {
  async function insertEvent(tx, event) {
    const [agencyId, locationId] = scope(tx);
    const res = await tx.query(
      `INSERT INTO sales_cadence_events (
        id, agency_id, location_id, cadence_id, enrollment_id, contact_id,
        opportunity_id, event_type, actor_id, details
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
      RETURNING *`,
      [
        randomUUID(), agencyId, locationId, event.cadenceId, event.enrollmentId,
        event.contactId, event.opportunityId || null, event.eventType,
        event.actorId || null, JSON.stringify(event.details || {})
      ]
    );
    return mapEvent(res.rows[0]);
  }

  return {
    async createCadence(tx, input, createdBy = null) {
      const [agencyId, locationId] = scope(tx);
      const normalized = normalizeSalesCadence(input);
      const id = randomUUID();
      const res = await tx.query(
        `INSERT INTO sales_cadences (
          id, agency_id, location_id, name, description, status, steps,
          exit_conditions, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9)
        RETURNING *`,
        [
          id, agencyId, locationId, normalized.name, normalized.description,
          normalized.status, JSON.stringify(normalized.steps),
          JSON.stringify(normalized.exitConditions), createdBy
        ]
      );
      return mapCadence(res.rows[0]);
    },

    async getCadence(tx, cadenceId) {
      const [agencyId, locationId] = scope(tx);
      const res = await tx.query(
        'SELECT * FROM sales_cadences WHERE agency_id=$1 AND location_id=$2 AND id=$3',
        [agencyId, locationId, cadenceId]
      );
      return mapCadence(res.rows[0]);
    },

    async listCadences(tx, { status = null, search = null } = {}) {
      const [agencyId, locationId] = scope(tx);
      const params = [agencyId, locationId];
      const filters = ['agency_id=$1', 'location_id=$2'];
      if (status && ['draft', 'active', 'paused', 'archived'].includes(status)) {
        params.push(status);
        filters.push(`status=$${params.length}`);
      }
      if (typeof search === 'string' && search.trim()) {
        params.push(`%${search.trim()}%`);
        filters.push(`name ILIKE $${params.length}`);
      }
      const res = await tx.query(
        `SELECT * FROM sales_cadences WHERE ${filters.join(' AND ')} ORDER BY updated_at DESC LIMIT 200`,
        params
      );
      return res.rows.map(mapCadence);
    },

    async updateCadence(tx, cadenceId, patch = {}) {
      const [agencyId, locationId] = scope(tx);
      const existing = await this.getCadence(tx, cadenceId);
      if (!existing) return null;
      const normalized = normalizeSalesCadence({
        name: patch.name ?? existing.name,
        description: patch.description ?? existing.description,
        status: patch.status ?? existing.status,
        steps: patch.steps ?? existing.steps,
        exitConditions: patch.exitConditions ?? existing.exitConditions
      });
      const res = await tx.query(
        `UPDATE sales_cadences
         SET name=$4, description=$5, status=$6, steps=$7::jsonb,
             exit_conditions=$8::jsonb, updated_at=now()
         WHERE agency_id=$1 AND location_id=$2 AND id=$3
         RETURNING *`,
        [
          agencyId, locationId, cadenceId, normalized.name, normalized.description,
          normalized.status, JSON.stringify(normalized.steps), JSON.stringify(normalized.exitConditions)
        ]
      );
      return mapCadence(res.rows[0]);
    },

    async createEnrollment(tx, {
      cadenceId, contact, opportunityId = null, assignedTo = null,
      startAt = new Date().toISOString(), enrolledBy = null
    } = {}) {
      const [agencyId, locationId] = scope(tx);
      if (!contact?.id) throw Object.assign(new Error('A contact is required'), { code: 'CONTACT_REQUIRED' });
      const cadence = await this.getCadence(tx, cadenceId);
      if (!cadence) throw Object.assign(new Error('Cadence not found'), { code: 'CADENCE_NOT_FOUND' });
      if (cadence.status !== 'active') {
        throw Object.assign(new Error('Only active cadences can accept enrollments'), { code: 'CADENCE_NOT_ACTIVE' });
      }

      const enrollmentId = randomUUID();
      const inserted = await tx.query(
        `INSERT INTO sales_cadence_enrollments (
          id, agency_id, location_id, cadence_id, contact_id, opportunity_id,
          status, total_steps, completed_steps, start_at, enrolled_by
        ) VALUES ($1,$2,$3,$4,$5,$6,'active',$7,0,$8,$9)
        RETURNING *`,
        [
          enrollmentId, agencyId, locationId, cadenceId, contact.id, opportunityId,
          cadence.steps.length, new Date(startAt), enrolledBy
        ]
      );
      const enrollment = mapEnrollment(inserted.rows[0]);
      const plan = buildCadenceTaskPlan({
        cadence,
        enrollmentId,
        contact,
        opportunityId,
        assignedTo,
        startAt
      });
      const tasks = [];
      for (const item of plan) {
        const task = await tasksRepo.createTask(tx, {
          ...item,
          agencyId,
          locationId,
          createdBy: enrolledBy,
          ownerUserId: enrolledBy
        });
        const stepRow = await tx.query(
          `INSERT INTO sales_cadence_step_executions (
            id, agency_id, location_id, enrollment_id, cadence_step_id,
            step_type, task_id, status, scheduled_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,'scheduled',$8)
          RETURNING *`,
          [
            randomUUID(), agencyId, locationId, enrollmentId,
            item.cadenceStepId, item.cadenceStepType, task.id, new Date(item.dueDate)
          ]
        );
        tasks.push(task);
        await insertEvent(tx, {
          cadenceId, enrollmentId, contactId: contact.id, opportunityId,
          eventType: 'step_task_created', actorId: enrolledBy,
          details: { taskId: task.id, stepId: item.cadenceStepId, stepType: item.cadenceStepType, dueDate: item.dueDate }
        });
      }
      await insertEvent(tx, {
        cadenceId, enrollmentId, contactId: contact.id, opportunityId,
        eventType: 'enrolled', actorId: enrolledBy,
        details: { cadenceName: cadence.name, taskCount: tasks.length, startAt }
      });
      return { enrollment, cadence, tasks };
    },

    async listEnrollments(tx, { contactId = null, cadenceId = null, status = null, limit = 100 } = {}) {
      const [agencyId, locationId] = scope(tx);
      const params = [agencyId, locationId];
      const filters = ['e.agency_id=$1', 'e.location_id=$2'];
      if (contactId) { params.push(contactId); filters.push(`e.contact_id=$${params.length}`); }
      if (cadenceId) { params.push(cadenceId); filters.push(`e.cadence_id=$${params.length}`); }
      if (status && ['active', 'paused', 'completed', 'stopped'].includes(status)) {
        params.push(status); filters.push(`e.status=$${params.length}`);
      }
      params.push(Math.min(200, Math.max(1, Number(limit) || 100)));
      const res = await tx.query(
        `SELECT e.*, c.name AS cadence_name FROM sales_cadence_enrollments e
         JOIN sales_cadences c
           ON c.agency_id=e.agency_id AND c.location_id=e.location_id AND c.id=e.cadence_id
         WHERE ${filters.join(' AND ')}
         ORDER BY e.created_at DESC LIMIT $${params.length}`,
        params
      );
      return res.rows.map(mapEnrollment);
    },

    async getEnrollment(tx, enrollmentId) {
      const [agencyId, locationId] = scope(tx);
      const res = await tx.query(
        `SELECT e.*, c.name AS cadence_name FROM sales_cadence_enrollments e
         JOIN sales_cadences c
           ON c.agency_id=e.agency_id AND c.location_id=e.location_id AND c.id=e.cadence_id
         WHERE e.agency_id=$1 AND e.location_id=$2 AND e.id=$3`,
        [agencyId, locationId, enrollmentId]
      );
      return mapEnrollment(res.rows[0]);
    },

    async updateEnrollmentStatus(tx, enrollmentId, status, actorId = null, reason = null) {
      const [agencyId, locationId] = scope(tx);
      if (!['active', 'paused', 'stopped'].includes(status)) {
        throw Object.assign(new Error('Invalid enrollment state'), { code: 'INVALID_ENROLLMENT_STATE' });
      }
      const current = await this.getEnrollment(tx, enrollmentId);
      if (!current) return null;
      if (['completed', 'stopped'].includes(current.status)) return current;
      const updated = await tx.query(
        `UPDATE sales_cadence_enrollments
         SET status=$4, stop_reason=$5,
             stopped_at=CASE WHEN $4='stopped' THEN now() ELSE stopped_at END,
             updated_at=now()
         WHERE agency_id=$1 AND location_id=$2 AND id=$3 RETURNING *`,
        [agencyId, locationId, enrollmentId, status, reason]
      );
      const enrollment = mapEnrollment(updated.rows[0]);
      if (status === 'paused' || status === 'stopped') {
        await tx.query(
          `UPDATE tasks SET status='cancelled', updated_at=now()
           WHERE agency_id=$1 AND location_id=$2 AND cadence_enrollment_id=$3
             AND status IN ('pending','in_progress')`,
          [agencyId, locationId, enrollmentId]
        );
      }
      if (status === 'active' && current.status === 'paused') {
        await tx.query(
          `UPDATE tasks t SET status='pending', updated_at=now()
           FROM sales_cadence_step_executions s
           WHERE t.agency_id=$1 AND t.location_id=$2 AND t.cadence_enrollment_id=$3
             AND t.id=s.task_id AND s.agency_id=$1 AND s.location_id=$2
             AND s.enrollment_id=$3 AND s.status='scheduled' AND t.status='cancelled'`,
          [agencyId, locationId, enrollmentId]
        );
      }
      if (status === 'stopped') {
        await tx.query(
          `UPDATE sales_cadence_step_executions SET status='cancelled', updated_at=now()
           WHERE agency_id=$1 AND location_id=$2 AND enrollment_id=$3 AND status='scheduled'`,
          [agencyId, locationId, enrollmentId]
        );
      }
      await insertEvent(tx, {
        cadenceId: enrollment.cadenceId, enrollmentId, contactId: enrollment.contactId,
        opportunityId: enrollment.opportunityId,
        eventType: status === 'stopped' ? 'stopped' : (status === 'paused' ? 'paused' : 'resumed'),
        actorId, details: { reason }
      });
      return enrollment;
    },

    async stopActiveForContact(tx, contactId, eventType, actorId = null) {
      const [agencyId, locationId] = scope(tx);
      const reasonMap = {
        contact_replied: ['onReply', 'contact_replied'],
        appointment_booked: ['onAppointmentBooked', 'appointment_booked'],
        deal_closed: ['onDealClosed', 'deal_closed'],
        opt_out: ['onOptOut', 'opt_out']
      };
      const condition = reasonMap[eventType];
      if (!condition || !contactId) return [];
      const stopped = await tx.query(
        `UPDATE sales_cadence_enrollments e
         SET status='stopped', stop_reason=$4, stopped_at=now(), updated_at=now()
         FROM sales_cadences c
         WHERE e.agency_id=$1 AND e.location_id=$2 AND e.contact_id=$3
           AND e.status IN ('active','paused')
           AND c.agency_id=e.agency_id AND c.location_id=e.location_id AND c.id=e.cadence_id
           AND COALESCE((c.exit_conditions->>$5)::boolean, true)=true
         RETURNING e.*`,
        [agencyId, locationId, contactId, condition[1], condition[0]]
      );
      const enrollments = stopped.rows.map(mapEnrollment);
      for (const enrollment of enrollments) {
        await tx.query(
          `UPDATE tasks SET status='cancelled', updated_at=now()
           WHERE agency_id=$1 AND location_id=$2 AND cadence_enrollment_id=$3
             AND status IN ('pending','in_progress')`,
          [agencyId, locationId, enrollment.id]
        );
        await tx.query(
          `UPDATE sales_cadence_step_executions SET status='cancelled', updated_at=now()
           WHERE agency_id=$1 AND location_id=$2 AND enrollment_id=$3 AND status='scheduled'`,
          [agencyId, locationId, enrollment.id]
        );
        await insertEvent(tx, {
          cadenceId: enrollment.cadenceId, enrollmentId: enrollment.id,
          contactId: enrollment.contactId, opportunityId: enrollment.opportunityId,
          eventType: 'stopped', actorId, details: { reason: condition[1], sourceEvent: eventType }
        });
      }
      return enrollments;
    },

    async completeTaskStep(tx, { taskId, actorId = null } = {}) {
      const [agencyId, locationId] = scope(tx);
      const found = await tx.query(
        `SELECT s.*, e.cadence_id, e.contact_id, e.opportunity_id, e.total_steps
         FROM sales_cadence_step_executions s
         JOIN sales_cadence_enrollments e
           ON e.agency_id=s.agency_id AND e.location_id=s.location_id AND e.id=s.enrollment_id
         WHERE s.agency_id=$1 AND s.location_id=$2 AND s.task_id=$3 AND s.status='scheduled'`,
        [agencyId, locationId, taskId]
      );
      if (!found.rows[0]) return null;
      const row = found.rows[0];
      await tx.query(
        `UPDATE sales_cadence_step_executions SET status='completed', completed_at=now(), updated_at=now()
         WHERE agency_id=$1 AND location_id=$2 AND id=$3 AND status='scheduled'`,
        [agencyId, locationId, row.id]
      );
      const progress = await tx.query(
        `UPDATE sales_cadence_enrollments e
         SET completed_steps = (SELECT COUNT(*)::int FROM sales_cadence_step_executions s
           WHERE s.agency_id=e.agency_id AND s.location_id=e.location_id
             AND s.enrollment_id=e.id AND s.status='completed'),
             status = CASE WHEN (SELECT COUNT(*) FROM sales_cadence_step_executions s
               WHERE s.agency_id=e.agency_id AND s.location_id=e.location_id
                 AND s.enrollment_id=e.id AND s.status IN ('completed','cancelled')) >= e.total_steps
               THEN 'completed' ELSE e.status END,
             completed_at = CASE WHEN (SELECT COUNT(*) FROM sales_cadence_step_executions s
               WHERE s.agency_id=e.agency_id AND s.location_id=e.location_id
                 AND s.enrollment_id=e.id AND s.status IN ('completed','cancelled')) >= e.total_steps
               THEN now() ELSE e.completed_at END,
             updated_at=now()
         WHERE e.agency_id=$1 AND e.location_id=$2 AND e.id=$3 RETURNING e.*`,
        [agencyId, locationId, row.enrollment_id]
      );
      const enrollment = mapEnrollment(progress.rows[0]);
      await insertEvent(tx, {
        cadenceId: row.cadence_id, enrollmentId: row.enrollment_id,
        contactId: row.contact_id, opportunityId: row.opportunity_id,
        eventType: 'step_completed', actorId,
        details: { taskId, stepId: row.cadence_step_id }
      });
      if (enrollment?.status === 'completed') {
        await insertEvent(tx, {
          cadenceId: row.cadence_id, enrollmentId: row.enrollment_id,
          contactId: row.contact_id, opportunityId: row.opportunity_id,
          eventType: 'completed', actorId, details: { completedSteps: enrollment.completedSteps }
        });
      }
      return enrollment;
    },

    async listEventsForContact(tx, contactId, limit = 100) {
      const [agencyId, locationId] = scope(tx);
      const res = await tx.query(
        `SELECT * FROM sales_cadence_events
         WHERE agency_id=$1 AND location_id=$2 AND contact_id=$3
         ORDER BY occurred_at DESC LIMIT $4`,
        [agencyId, locationId, contactId, Math.min(500, Math.max(1, Number(limit) || 100))]
      );
      return res.rows.map(mapEvent);
    }
  };
}
