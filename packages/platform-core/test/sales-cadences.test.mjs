import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSalesCadence,
  buildCadenceTaskPlan,
  getCadenceExitReason,
  stopSalesCadencesInMemory
} from '../src/sales-cadences.mjs';

test('normalizes a bounded manual-first sales cadence definition', () => {
  const cadence = normalizeSalesCadence({
    name: 'New lead follow-up',
    steps: [
      { id: 'call-1', type: 'call', title: 'Discovery call', instructions: 'Confirm business need', delayDays: 0 },
      { id: 'email-1', type: 'email', title: 'Send proposal recap', instructions: 'Use approved template', delayDays: 2 }
    ]
  });

  assert.equal(cadence.name, 'New lead follow-up');
  assert.equal(cadence.status, 'draft');
  assert.equal(cadence.steps.length, 2);
  assert.equal(cadence.steps[0].priority, 'medium');
  assert.deepEqual(cadence.exitConditions, {
    onReply: true,
    onAppointmentBooked: true,
    onDealClosed: true,
    onOptOut: true
  });
});

test('rejects invalid cadence steps, duplicate IDs and excessive delays', () => {
  assert.throws(() => normalizeSalesCadence({ name: 'Bad', steps: [] }), { code: 'INVALID_CADENCE' });
  assert.throws(() => normalizeSalesCadence({ name: 'Bad', steps: [{ id: 'x', type: 'whatsapp', title: 'Send' }] }), { code: 'INVALID_CADENCE' });
  assert.throws(() => normalizeSalesCadence({ name: 'Bad', steps: [
    { id: 'same', type: 'task', title: 'A' },
    { id: 'same', type: 'task', title: 'B' }
  ] }), { code: 'INVALID_CADENCE' });
  assert.throws(() => normalizeSalesCadence({ name: 'Bad', steps: [{ id: 'late', type: 'task', title: 'Later', delayDays: 400 }] }), { code: 'INVALID_CADENCE' });
});

test('builds deterministic manual task plans with cumulative due dates', () => {
  const cadence = normalizeSalesCadence({
    name: 'Follow-up',
    steps: [
      { id: 'call', type: 'call', title: 'Discovery', delayDays: 0 },
      { id: 'email', type: 'email', title: 'Recap', delayDays: 2 },
      { id: 'task', type: 'task', title: 'Check response', delayDays: 3 }
    ]
  });
  const plan = buildCadenceTaskPlan({
    cadence,
    enrollmentId: 'enrollment-1',
    contact: { id: 'contact-1', firstName: 'Ava', lastName: 'Khan' },
    opportunityId: 'deal-1',
    assignedTo: 'user-1',
    startAt: '2026-12-20T10:00:00.000Z'
  });

  assert.equal(plan.length, 3);
  assert.equal(plan[0].title, 'Call: Discovery — Ava Khan');
  assert.equal(plan[1].title, 'Email: Recap — Ava Khan');
  assert.equal(plan[0].dueDate, '2026-12-20T10:00:00.000Z');
  assert.equal(plan[1].dueDate, '2026-12-22T10:00:00.000Z');
  assert.equal(plan[2].dueDate, '2026-12-25T10:00:00.000Z');
  assert.equal(plan[1].cadenceStepId, 'email');
  assert.equal(plan[1].cadenceEnrollmentId, 'enrollment-1');
  assert.equal(plan[1].opportunityId, 'deal-1');
});

test('maps CRM events to cadence exit reasons only when configured', () => {
  const cadence = normalizeSalesCadence({
    name: 'Follow-up',
    exitConditions: { onReply: false, onAppointmentBooked: true },
    steps: [{ id: 'call', type: 'call', title: 'Call' }]
  });
  assert.equal(getCadenceExitReason('contact_replied', cadence.exitConditions), null);
  assert.equal(getCadenceExitReason('appointment_booked', cadence.exitConditions), 'appointment_booked');
  assert.equal(getCadenceExitReason('opt_out', cadence.exitConditions), 'opt_out');
  assert.equal(getCadenceExitReason('unknown_event', cadence.exitConditions), null);
});

test('automatic cadence exit stops active enrollments and cancels only their generated tasks', () => {
  const state = { records: {
    salesCadences: [{
      id: 'cadence-1', agencyId: 'agency-1', locationId: 'loc-1',
      exitConditions: { onReply: true, onAppointmentBooked: false, onDealClosed: true, onOptOut: true }
    }],
    salesCadenceEnrollments: [
      { id: 'enrollment-1', cadenceId: 'cadence-1', agencyId: 'agency-1', locationId: 'loc-1', contactId: 'contact-1', status: 'active' },
      { id: 'enrollment-2', cadenceId: 'cadence-1', agencyId: 'agency-1', locationId: 'loc-1', contactId: 'contact-2', status: 'active' }
    ],
    tasks: [
      { id: 'task-1', agencyId: 'agency-1', locationId: 'loc-1', cadenceEnrollmentId: 'enrollment-1', status: 'pending' },
      { id: 'task-2', agencyId: 'agency-1', locationId: 'loc-1', cadenceEnrollmentId: 'enrollment-2', status: 'pending' }
    ],
    salesCadenceStepExecutions: [
      { enrollmentId: 'enrollment-1', status: 'scheduled' },
      { enrollmentId: 'enrollment-2', status: 'scheduled' }
    ],
    salesCadenceEvents: []
  }};
  const stopped = stopSalesCadencesInMemory(state, {
    agencyId: 'agency-1', locationId: 'loc-1', contactId: 'contact-1',
    eventType: 'contact_replied', actorId: 'webhook', now: '2026-12-20T12:00:00.000Z'
  });
  assert.equal(stopped.length, 1);
  assert.equal(state.records.salesCadenceEnrollments[0].status, 'stopped');
  assert.equal(state.records.salesCadenceEnrollments[1].status, 'active');
  assert.equal(state.records.tasks[0].status, 'cancelled');
  assert.equal(state.records.tasks[1].status, 'pending');
  assert.equal(state.records.salesCadenceEvents[0].details.reason, 'contact_replied');
});

test('automatic reply and opt-out events also stop paused cadence enrollments', () => {
  const state = { records: {
    salesCadences: [{
      id: 'cadence-1', agencyId: 'agency-1', locationId: 'loc-1',
      exitConditions: { onReply: true, onAppointmentBooked: true, onDealClosed: true, onOptOut: true }
    }],
    salesCadenceEnrollments: [{
      id: 'enrollment-paused', cadenceId: 'cadence-1', agencyId: 'agency-1',
      locationId: 'loc-1', contactId: 'contact-1', status: 'paused'
    }],
    tasks: [{ id: 'task-paused', agencyId: 'agency-1', locationId: 'loc-1', cadenceEnrollmentId: 'enrollment-paused', status: 'pending' }],
    salesCadenceStepExecutions: [{ enrollmentId: 'enrollment-paused', status: 'scheduled' }]
  }};
  const stopped = stopSalesCadencesInMemory(state, {
    agencyId: 'agency-1', locationId: 'loc-1', contactId: 'contact-1',
    eventType: 'opt_out', actorId: 'twilio'
  });
  assert.equal(stopped.length, 1);
  assert.equal(stopped[0].status, 'stopped');
  assert.equal(state.records.tasks[0].status, 'cancelled');
});
