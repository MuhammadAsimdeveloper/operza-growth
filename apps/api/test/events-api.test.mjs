import test from 'node:test';
import assert from 'node:assert/strict';
import { handleEventsRoutes } from '../routes/events.mjs';

function makeContext({ method, pathname, body = {}, pool = null, actor = null } = {}) {
  const result = { status: null, body: null };
  return {
    req: { method, url: pathname, headers: { 'idempotency-key': 'request-1' } },
    res: {},
    result,
    ctx: {
      method,
      pathname,
      actor: actor || {
        user: { id: 'owner-1', role: 'owner' },
        membership: { role: 'owner', status: 'active' },
        permissions: ['*']
      },
      agency: { id: 'agency-1' },
      activeLocation: { id: 'location-1' },
      pgPool: pool,
      readBody: async () => body,
      sendJson(_res, status, payload) { result.status = status; result.body = payload; },
      auditLog() {},
      broadcast() {}
    }
  };
}

function tenantPool(queryHandler) {
  return {
    query: queryHandler,
    async connect() {
      return {
        async query(sql, params) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
          if (sql.includes('set_config')) return { rows: [] };
          return queryHandler(sql, params);
        },
        release() {}
      };
    }
  };
}

test('Events API rejects unauthorised event management', async () => {
  const pool = tenantPool(async () => ({ rows: [] }));
  const { req, res, ctx, result } = makeContext({
    method: 'POST',
    pathname: '/api/events',
    body: {},
    pool,
    actor: { user: { id: 'viewer-1', role: 'viewer' }, membership: { role: 'viewer' }, permissions: ['events:read'] }
  });
  assert.equal(await handleEventsRoutes(req, res, ctx), true);
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'FORBIDDEN');
});

test('Events API validates event configuration before attempting persistence', async () => {
  const pool = tenantPool(async () => ({ rows: [] }));
  const { req, res, ctx, result } = makeContext({
    method: 'POST',
    pathname: '/api/events',
    body: { name: 'Invalid Event', startsAt: 'not a date', endsAt: 'not a date' },
    pool
  });
  assert.equal(await handleEventsRoutes(req, res, ctx), true);
  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'INVALID_EVENT');
});

test('public event lookup resolves the tenant from the public slug index before reading tenant data', async () => {
  const scope = { agency_id: 'agency-1', location_id: 'location-1', event_id: 'event-00000000-0000-0000-0000-000000000001' };
  const eventRow = {
    id: scope.event_id,
    agency_id: scope.agency_id,
    location_id: scope.location_id,
    name: 'Public launch',
    description: 'An open event',
    slug: 'public-launch',
    starts_at: '2027-03-01T04:00:00.000Z',
    ends_at: '2027-03-01T06:00:00.000Z',
    timezone: 'Asia/Karachi',
    venue_name: '',
    venue_address: '',
    online_url: '',
    capacity: 100,
    currency: 'PKR',
    status: 'published',
    registration_count: 0
  };
  const pool = tenantPool(async (sql) => {
    if (sql.includes('FROM events e')) return { rows: [eventRow] };
    if (sql.includes('FROM event_ticket_types')) {
      return { rows: [{ id: 'ticket-1', event_id: scope.event_id, name: 'General', price_minor: '0', currency: 'PKR', capacity: 100, status: 'active' }] };
    }
    return { rows: [] };
  });
  const originalPoolQuery = pool.query;
  pool.query = async (sql, params) => {
    if (sql.includes('event_public_index')) {
      assert.equal(params[0], 'public-launch');
      return { rows: [scope] };
    }
    return originalPoolQuery(sql, params);
  };
  const { req, res, ctx, result } = makeContext({
    method: 'GET',
    pathname: '/api/events/public/public-launch',
    pool,
    actor: null
  });
  delete ctx.actor;
  delete ctx.agency;
  delete ctx.activeLocation;

  assert.equal(await handleEventsRoutes(req, res, ctx), true);
  assert.equal(result.status, 200);
  assert.equal(result.body.event.name, 'Public launch');
  assert.equal(result.body.event.agencyId, undefined);
  assert.equal(result.body.event.ticketTypes[0].priceMinor, 0);
});

test('event public registration fails closed without persistent storage', async () => {
  const { req, res, ctx, result } = makeContext({
    method: 'POST',
    pathname: '/api/events/public/public-launch/register',
    body: { attendeeName: 'Jane Doe', email: 'jane@example.com', ticketTypeId: 'ticket-1' }
  });
  ctx.pgPool = null;
  assert.equal(await handleEventsRoutes(req, res, ctx), true);
  assert.equal(result.status, 503);
  assert.equal(result.body.code, 'EVENT_STORAGE_UNAVAILABLE');
});

test('event owner can cancel an active or unpaid attendee registration within the tenant', async () => {
  const eventId = '11111111-1111-4111-8111-111111111111';
  const registrationId = '22222222-2222-4222-8222-222222222222';
  const statements = [];
  const pool = tenantPool(async (sql, params) => {
    statements.push({ sql, params });
    if (sql.includes('UPDATE event_registrations')) {
      return { rows: [{
        id: registrationId,
        event_id: eventId,
        ticket_type_id: 'ticket-1',
        attendee_name: 'Jane Doe',
        attendee_email: 'jane@example.com',
        attendee_phone: '',
        ticket_code: 'REVOKED-TICKET-CODE',
        status: 'cancelled',
        answers: {},
        registered_at: '2026-12-17T00:00:00.000Z'
      }] };
    }
    return { rows: [] };
  });
  const { req, res, ctx, result } = makeContext({
    method: 'POST',
    pathname: '/api/events/' + eventId + '/attendees/' + registrationId + '/cancel',
    pool
  });

  assert.equal(await handleEventsRoutes(req, res, ctx), true);
  assert.equal(result.status, 200);
  assert.equal(result.body.attendee.status, 'cancelled');
  assert.equal('ticketCode' in result.body.attendee, false);
  const update = statements.find((call) => call.sql.includes('UPDATE event_registrations'));
  assert.deepEqual(update.params, ['agency-1', 'location-1', eventId, registrationId]);
  assert.match(update.sql, /status IN \('registered', 'pending_payment'\)/);
});

test('event cancellation rejects checked-in registrations and does not issue a refund', async () => {
  const eventId = '11111111-1111-4111-8111-111111111111';
  const registrationId = '22222222-2222-4222-8222-222222222222';
  const pool = tenantPool(async (sql) => {
    if (sql.includes('UPDATE event_registrations')) return { rows: [] };
    if (sql.includes('SELECT status FROM event_registrations')) return { rows: [{ status: 'checked_in' }] };
    return { rows: [] };
  });
  const { req, res, ctx, result } = makeContext({
    method: 'POST',
    pathname: '/api/events/' + eventId + '/attendees/' + registrationId + '/cancel',
    pool
  });
  assert.equal(await handleEventsRoutes(req, res, ctx), true);
  assert.equal(result.status, 409);
  assert.equal(result.body.code, 'EVENT_REGISTRATION_NOT_CANCELLABLE');
});

test('public event cancellation hashes the attendee token and cancels only the matching registration', async () => {
  const eventId = '11111111-1111-4111-8111-111111111111';
  const cancellationToken = 'a'.repeat(43);
  const expectedHash = (await import('node:crypto')).createHash('sha256').update(cancellationToken).digest('hex');
  const statements = [];
  const pool = tenantPool(async (sql, params = []) => {
    statements.push({ sql, params });
    if (sql.includes('event_public_index')) {
      return { rows: [{ agency_id: 'agency-1', location_id: 'location-1', event_id: eventId }] };
    }
    if (sql.includes("SET status='cancelled', cancellation_token_hash=NULL")) {
      return { rows: [{
        id: '22222222-2222-4222-8222-222222222222',
        event_id: eventId,
        ticket_type_id: 'ticket-1',
        attendee_name: 'Jane Doe',
        attendee_email: 'jane@example.com',
        ticket_code: 'REVOKED',
        status: 'cancelled'
      }] };
    }
    return { rows: [] };
  });

  const { req, res, ctx, result } = makeContext({
    method: 'POST',
    pathname: '/api/events/public/public-launch/cancel',
    body: { cancellationToken },
    pool
  });
  delete ctx.actor;
  delete ctx.agency;
  delete ctx.activeLocation;

  assert.equal(await handleEventsRoutes(req, res, ctx), true);
  assert.equal(result.status, 200);
  assert.equal(result.body.cancelled, true);
  const cancellationQuery = statements.find((entry) => entry.sql.includes("SET status='cancelled', cancellation_token_hash=NULL"));
  assert.ok(cancellationQuery);
  assert.equal(cancellationQuery.params[3], expectedHash);
  assert.notEqual(cancellationQuery.params[3], cancellationToken);
  assert.match(cancellationQuery.sql, /agency_id=\$1 AND location_id=\$2 AND event_id=\$3/);
});

test('public event cancellation rejects missing or malformed tokens without querying registration records', async () => {
  let registrationQueries = 0;
  const pool = tenantPool(async (sql) => {
    if (sql.includes('event_public_index')) {
      return { rows: [{ agency_id: 'agency-1', location_id: 'location-1', event_id: '11111111-1111-4111-8111-111111111111' }] };
    }
    if (sql.includes('UPDATE event_registrations')) registrationQueries += 1;
    return { rows: [] };
  });
  const { req, res, ctx, result } = makeContext({
    method: 'POST',
    pathname: '/api/events/public/public-launch/cancel',
    body: { cancellationToken: 'not-a-valid-cancellation-token' },
    pool
  });
  delete ctx.actor;
  delete ctx.agency;
  delete ctx.activeLocation;

  assert.equal(await handleEventsRoutes(req, res, ctx), true);
  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'EVENT_CANCELLATION_TOKEN_REQUIRED');
  assert.equal(registrationQueries, 0);
});
