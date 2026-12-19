const CADENCE_NAME_MAX = 120;
const STEP_TITLE_MAX = 160;
const STEP_INSTRUCTIONS_MAX = 2000;
const STEP_ID = /^[a-z][a-z0-9_-]{0,63}$/;
const STEP_TYPES = new Set(['task', 'call', 'email']);
const PRIORITIES = new Set(['low', 'medium', 'high', 'urgent']);

function invalid(message) {
  return Object.assign(new TypeError(message), { code: 'INVALID_CADENCE' });
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function normalizeSalesCadence(input = {}) {
  if (!isPlainObject(input)) throw invalid('Cadence payload must be an object');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > CADENCE_NAME_MAX) {
    throw invalid(`Cadence name must be between 1 and ${CADENCE_NAME_MAX} characters`);
  }
  if (input.steps !== undefined && !Array.isArray(input.steps)) {
    throw invalid('Cadence steps must be an array');
  }
  const rawSteps = input.steps || [];
  if (rawSteps.length < 1 || rawSteps.length > 30) {
    throw invalid('A cadence must contain between 1 and 30 steps');
  }
  const seen = new Set();
  const steps = rawSteps.map((step, index) => {
    if (!isPlainObject(step)) throw invalid(`Cadence step ${index + 1} must be an object`);
    const id = typeof step.id === 'string' ? step.id.trim() : '';
    const type = typeof step.type === 'string' ? step.type.trim().toLowerCase() : '';
    const title = typeof step.title === 'string' ? step.title.trim() : '';
    const instructions = typeof step.instructions === 'string' ? step.instructions.trim() : '';
    const delayDays = step.delayDays === undefined ? 0 : Number(step.delayDays);
    const priority = PRIORITIES.has(step.priority) ? step.priority : 'medium';
    if (!STEP_ID.test(id)) throw invalid(`Cadence step ${index + 1} requires a lower-case stable ID`);
    if (seen.has(id)) throw invalid(`Duplicate cadence step ID: ${id}`);
    if (!STEP_TYPES.has(type)) throw invalid(`Unsupported cadence step type: ${type || '(empty)'}`);
    if (!title || title.length > STEP_TITLE_MAX) throw invalid(`Step ${id} title must be between 1 and ${STEP_TITLE_MAX} characters`);
    if (instructions.length > STEP_INSTRUCTIONS_MAX) throw invalid(`Step ${id} instructions exceed ${STEP_INSTRUCTIONS_MAX} characters`);
    if (!Number.isInteger(delayDays) || delayDays < 0 || delayDays > 365) {
      throw invalid(`Step ${id} delayDays must be an integer between 0 and 365`);
    }
    seen.add(id);
    return { id, type, title, instructions, delayDays, priority };
  });

  const exitInput = input.exitConditions === undefined ? {} : input.exitConditions;
  if (!isPlainObject(exitInput)) throw invalid('exitConditions must be an object');
  const exitConditions = {};
  for (const key of ['onReply', 'onAppointmentBooked', 'onDealClosed', 'onOptOut']) {
    if (exitInput[key] !== undefined && typeof exitInput[key] !== 'boolean') {
      throw invalid(`exitConditions.${key} must be a boolean`);
    }
    exitConditions[key] = exitInput[key] !== false;
  }

  const status = ['draft', 'active', 'paused', 'archived'].includes(input.status) ? input.status : 'draft';
  return {
    name,
    description: typeof input.description === 'string' ? input.description.trim().slice(0, 2000) : '',
    status,
    steps,
    exitConditions
  };
}

/**
 * Converts manual cadence steps into ordinary CRM tasks. Email/call steps are
 * reminders for a human operator; this function never sends external messages.
 * delayDays is cumulative between steps, so tasks are scheduled relative to the
 * enrollment start time without requiring a second scheduler.
 */
export function buildCadenceTaskPlan({
  cadence,
  enrollmentId,
  contact,
  opportunityId = null,
  assignedTo = null,
  startAt = new Date().toISOString()
} = {}) {
  if (!cadence || !Array.isArray(cadence.steps) || !enrollmentId || !contact?.id) {
    throw invalid('A cadence, enrollment ID and contact are required to build tasks');
  }
  const start = new Date(startAt);
  if (!Number.isFinite(start.getTime())) throw invalid('startAt must be a valid date');

  let elapsedDays = 0;
  const contactName = [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim() || 'Contact';
  return cadence.steps.map((step, index) => {
    elapsedDays += step.delayDays || 0;
    const due = new Date(start.getTime());
    due.setUTCDate(due.getUTCDate() + elapsedDays);
    const prefix = step.type === 'call' ? 'Call: ' : step.type === 'email' ? 'Email: ' : '';
    const notes = [
      step.instructions,
      `Sales cadence: ${cadence.name}`,
      `Step ${index + 1} of ${cadence.steps.length}`
    ].filter(Boolean).join('\n');
    return {
      title: `${prefix}${step.title} — ${contactName}`.slice(0, 200),
      notes,
      contactId: contact.id,
      opportunityId,
      assignedTo,
      priority: step.priority || 'medium',
      status: 'pending',
      dueDate: due.toISOString(),
      cadenceEnrollmentId: enrollmentId,
      cadenceStepId: step.id,
      cadenceStepType: step.type
    };
  });
}

export function getCadenceExitReason(eventType, exitConditions = {}) {
  const mapping = {
    contact_replied: ['onReply', 'contact_replied'],
    appointment_booked: ['onAppointmentBooked', 'appointment_booked'],
    deal_closed: ['onDealClosed', 'deal_closed'],
    opt_out: ['onOptOut', 'opt_out']
  };
  const entry = mapping[eventType];
  if (!entry || exitConditions[entry[0]] === false) return null;
  return entry[1];
}


/**
 * Zero-database fallback used only by the local JSON store. It mirrors the
 * tenant-scoped repository's exit semantics and cancels only tasks generated
 * by an active enrollment.
 */
export function stopSalesCadencesInMemory(state, {
  agencyId,
  locationId,
  contactId,
  eventType,
  actorId = 'system',
  now = new Date().toISOString()
} = {}) {
  if (!state?.records || !agencyId || !locationId || !contactId) return [];
  const cadences = state.records.salesCadences || [];
  const enrollments = state.records.salesCadenceEnrollments || [];
  const stopped = [];

  for (const enrollment of enrollments) {
    if (
      enrollment.agencyId !== agencyId || enrollment.locationId !== locationId
      || enrollment.contactId !== contactId || !['active', 'paused'].includes(enrollment.status)
    ) continue;
    const cadence = cadences.find(item =>
      item.id === enrollment.cadenceId && item.agencyId === agencyId && item.locationId === locationId
    );
    const reason = getCadenceExitReason(eventType, cadence?.exitConditions || {});
    if (!reason) continue;

    enrollment.status = 'stopped';
    enrollment.stopReason = reason;
    enrollment.stoppedAt = now;
    enrollment.updatedAt = now;
    for (const task of state.records.tasks || []) {
      if (
        task.agencyId === agencyId && task.locationId === locationId
        && task.cadenceEnrollmentId === enrollment.id
        && ['pending', 'in_progress'].includes(task.status)
      ) {
        task.status = 'cancelled';
        task.updatedAt = now;
      }
    }
    for (const step of state.records.salesCadenceStepExecutions || []) {
      if (step.enrollmentId === enrollment.id && step.status === 'scheduled') {
        step.status = 'cancelled';
        step.updatedAt = now;
      }
    }
    state.records.salesCadenceEvents = state.records.salesCadenceEvents || [];
    state.records.salesCadenceEvents.push({
      id: `cadence-event-${enrollment.id}-${eventType}-${now}`,
      agencyId, locationId, cadenceId: enrollment.cadenceId,
      enrollmentId: enrollment.id, contactId, opportunityId: enrollment.opportunityId || null,
      type: 'stopped', actorId,
      details: { reason, sourceEvent: eventType },
      date: now
    });
    stopped.push(enrollment);
  }
  return stopped;
}
