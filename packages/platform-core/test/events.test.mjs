import test from 'node:test';
import assert from 'node:assert/strict';
import { slugifyEventName, validateEventInput, validateEventRegistration } from '../src/events.mjs';

test('event validation normalizes event fields and ticket types', () => {
  const result = validateEventInput({
    name: 'Operza Product Launch',
    startsAt: '2027-03-01T09:00:00+05:00',
    endsAt: '2027-03-01T11:00:00+05:00',
    timezone: 'Asia/Karachi',
    capacity: 100,
    currency: 'PKR',
    ticketTypes: [
      { name: 'General Admission', priceMinor: 0, currency: 'PKR', capacity: 100 },
      { name: 'VIP', priceMinor: 250000, currency: 'PKR', capacity: 10 }
    ]
  });
  assert.equal(result.valid, true);
  assert.equal(result.value.slug, 'operza-product-launch');
  assert.equal(result.value.currency, 'PKR');
  assert.equal(result.value.ticketTypes[1].priceMinor, 250000);
  assert.equal(result.value.startsAt, '2027-03-01T04:00:00.000Z');
});

test('event validation rejects invalid temporal order, timezone and money precision', () => {
  const result = validateEventInput({
    name: 'Bad Event',
    startsAt: '2027-03-01T11:00:00Z',
    endsAt: '2027-03-01T09:00:00Z',
    timezone: 'Mars/Olympus',
    currency: 'USD',
    ticketTypes: [{ name: 'Paid', priceMinor: 2.5 }]
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === 'EVENT_END_BEFORE_START'));
  assert.ok(result.errors.some((item) => item.code === 'INVALID_TIMEZONE'));
  assert.ok(result.errors.some((item) => item.code === 'INVALID_TICKET_PRICE'));
});

test('event registration normalizes email and rejects missing attendee data', () => {
  const result = validateEventRegistration({
    attendeeName: 'Jane Doe',
    email: ' JANE@EXAMPLE.COM ',
    ticketTypeId: 'ticket-1',
    phone: '+923001234567',
    answers: { company: 'Acme' }
  });
  assert.equal(result.valid, true);
  assert.equal(result.value.email, 'jane@example.com');
  assert.equal(result.value.ticketTypeId, 'ticket-1');

  const invalid = validateEventRegistration({ attendeeName: '', email: 'nope', ticketTypeId: '' });
  assert.equal(invalid.valid, false);
});

test('event slug is URL-safe and bounded', () => {
  assert.equal(slugifyEventName('  My First Event!  '), 'my-first-event');
  assert.ok(slugifyEventName('A'.repeat(140)).length <= 80);
});
