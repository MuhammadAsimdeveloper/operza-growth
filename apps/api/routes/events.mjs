/**
 * Operza Events & Ticketing API.
 * Public lookup is resolved through the deliberately minimal published-slug index;
 * event and attendee records are always read/written inside a tenant RLS transaction.
 */
import { createHash, randomBytes } from 'node:crypto';
import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';
import { createEventsRepository } from '../../../packages/db/lib/events-repository.mjs';
import { validateEventInput, validateEventRegistration } from '../../../packages/platform-core/src/events.mjs';
import { checkActorPermission } from '../../../packages/platform-core/src/security/route-authz.mjs';

const eventsRepo = createEventsRepository();

function canReadEvents(actor) {
  return checkActorPermission(actor, 'events:read');
}
function canWriteEvents(actor) {
  return checkActorPermission(actor, 'events:write');
}
function errorStatus(code) {
  if (code === 'FORBIDDEN') return 403;
  if (code === 'EVENT_NOT_AVAILABLE') return 404;
  if (code === 'EVENT_SOLD_OUT' || code === 'TICKET_SOLD_OUT' || code === 'DUPLICATE_EVENT_REGISTRATION' || code === 'ATTENDEE_ALREADY_CHECKED_IN') return 409;
  if (code === 'TICKET_TYPE_UNAVAILABLE' || code === 'CHECK_IN_REFERENCE_REQUIRED' || code === 'REGISTRATION_NOT_CHECK_IN_ELIGIBLE') return 400;
  return 500;
}

export async function handleEventsRoutes(req, res, ctx) {
  const {
    method, pathname, actor, agency, activeLocation, pgPool,
    readBody, sendJson, auditLog, broadcast
  } = ctx;
  if (!pathname.startsWith('/api/events')) return false;

  if (pathname === '/api/events' || pathname.startsWith('/api/events/')) {
    // Public event pages use a non-sensitive slug index to resolve a trusted tenant.
    const publicMatch = pathname.match(/^\/api\/events\/public\/([a-z0-9-]{1,80})(?:\/(register|cancel))?$/);
    if (publicMatch) {
      if (!pgPool) {
        sendJson(res, 503, { error: 'Public event registration requires durable storage.', code: 'EVENT_STORAGE_UNAVAILABLE' });
        return true;
      }
      const slug = publicMatch[1];
      try {
        const scope = await eventsRepo.getPublicScope(pgPool, slug);
        if (!scope) {
          sendJson(res, 404, { error: 'Event not found.', code: 'EVENT_NOT_FOUND' });
          return true;
        }
        const tenantCtx = { agencyId: scope.agency_id, locationId: scope.location_id, actorId: 'public-event' };
        if (method === 'GET' && !publicMatch[2]) {
          const event = await runInTenantTx(pgPool, tenantCtx, tx => eventsRepo.getPublicEvent(tx, scope.event_id));
          sendJson(res, event ? 200 : 404, event ? { event } : { error: 'Event not found.', code: 'EVENT_NOT_FOUND' });
          return true;
        }
        if (method === 'POST' && publicMatch[2] === 'cancel') {
          const body = await readBody(req);
          const cancellationToken = String(body?.cancellationToken || '').trim();
          if (!/^[A-Za-z0-9_-]{40,100}$/.test(cancellationToken)) {
            sendJson(res, 400, { error: 'A valid cancellation token is required.', code: 'EVENT_CANCELLATION_TOKEN_REQUIRED' });
            return true;
          }
          const tokenHash = createHash('sha256').update(cancellationToken).digest('hex');
          const cancelled = await runInTenantTx(pgPool, tenantCtx, tx =>
            eventsRepo.cancelAttendeeByToken(tx, scope.event_id, tokenHash)
          );
          if (!cancelled) {
            sendJson(res, 404, { error: 'No active registration matches this cancellation token.', code: 'EVENT_CANCELLATION_NOT_FOUND' });
            return true;
          }
          auditLog?.('events.public_registration_cancelled', null, {
            eventId: scope.event_id,
            registrationId: cancelled.id
          });
          broadcast?.('events.registration.cancelled', {
            eventId: scope.event_id,
            registrationId: cancelled.id,
            status: 'cancelled'
          });
          sendJson(res, 200, {
            success: true,
            cancelled: true,
            message: 'Your registration has been cancelled. If you paid for this ticket, contact the event organiser about any refund.'
          });
          return true;
        }
        if (method === 'POST' && publicMatch[2] === 'register') {
          const body = await readBody(req);
          const validation = validateEventRegistration(body || {});
          if (!validation.valid) {
            sendJson(res, 400, { error: validation.errors[0]?.message || 'Registration details are invalid.', code: 'INVALID_EVENT_REGISTRATION', details: validation.errors });
            return true;
          }
          const idempotencyKey = String(req.headers?.['idempotency-key'] || req.headers?.['x-idempotency-key'] || '').trim().slice(0, 180) || null;
          const cancellationToken = randomBytes(32).toString('base64url');
          const cancellationTokenHash = createHash('sha256').update(cancellationToken).digest('hex');
          const registration = await runInTenantTx(pgPool, tenantCtx, tx =>
            eventsRepo.registerAttendee(
              tx, scope.event_id, validation.value, idempotencyKey, cancellationTokenHash
            )
          );
          if (!registration.deduplicated) {
            broadcast?.('events.registration.created', {
              eventId: scope.event_id,
              registrationId: registration.registration.id,
              status: registration.registration.status
            });
          }
          sendJson(res, registration.paymentRequired ? 202 : 201, {
            success: true,
            ...registration,
            // The raw cancellation token is shown once; only its SHA-256 hash is persisted.
            cancellationToken: registration.deduplicated ? undefined : cancellationToken,
            cancelUrl: '/api/events/public/' + encodeURIComponent(slug) + '/cancel',
            message: registration.paymentRequired
              ? 'Your ticket is reserved for 20 minutes. Payment is not configured for this event, so no paid ticket has been issued.'
              : 'Registration confirmed. Keep your ticket code for check-in.'
          });
          return true;
        }
        sendJson(res, 405, { error: 'Method not allowed.' });
        return true;
      } catch (error) {
        const code = error?.code || 'EVENT_REGISTRATION_ERROR';
        sendJson(res, errorStatus(code), { error: error.message || 'Event operation failed.', code });
        return true;
      }
    }
  }

  if (!actor || !agency?.id || !activeLocation?.id) {
    sendJson(res, 401, { error: 'Authenticated agency and workspace context required.', code: 'TENANT_CONTEXT_REQUIRED' });
    return true;
  }
  if (!pgPool) {
    sendJson(res, 503, { error: 'Events requires durable PostgreSQL storage in this workspace.', code: 'EVENT_STORAGE_UNAVAILABLE' });
    return true;
  }
  const tenantCtx = {
    agencyId: agency.id,
    locationId: activeLocation.id,
    actorId: actor?.user?.id || actor?.id || 'system'
  };

  if (method === 'GET' && pathname === '/api/events') {
    if (!canReadEvents(actor)) {
      sendJson(res, 403, { error: 'Events read permission required.', code: 'FORBIDDEN' });
      return true;
    }
    const events = await runInTenantTx(pgPool, tenantCtx, tx => eventsRepo.listEvents(tx));
    sendJson(res, 200, { events, persistence: { mode: 'postgres', available: true } });
    return true;
  }

  if (method === 'POST' && pathname === '/api/events') {
    if (!canWriteEvents(actor)) {
      sendJson(res, 403, { error: 'Events management permission required.', code: 'FORBIDDEN' });
      return true;
    }
    const body = await readBody(req);
    const validation = validateEventInput(body || {});
    if (!validation.valid) {
      sendJson(res, 400, { error: validation.errors[0]?.message || 'Event configuration is invalid.', code: 'INVALID_EVENT', details: validation.errors });
      return true;
    }
    try {
      const event = await runInTenantTx(pgPool, tenantCtx, tx =>
        eventsRepo.createEvent(tx, validation.value, { createdBy: tenantCtx.actorId })
      );
      auditLog?.('events.created', actor, { eventId: event.id, slug: event.slug });
      sendJson(res, 201, { event });
      return true;
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Event could not be created.', code: error.code || 'EVENT_CREATE_FAILED' });
      return true;
    }
  }

  const attendeeCancelMatch = pathname.match(/^\/api\/events\/([a-f0-9-]{36})\/attendees\/([a-f0-9-]{36})\/cancel$/i);
  if (method === 'POST' && attendeeCancelMatch) {
    if (!canWriteEvents(actor)) {
      sendJson(res, 403, { error: 'Events management permission required.', code: 'FORBIDDEN' });
      return true;
    }
    const eventId = attendeeCancelMatch[1];
    const registrationId = attendeeCancelMatch[2];
    try {
      const attendee = await runInTenantTx(pgPool, tenantCtx, tx =>
        eventsRepo.cancelAttendee(tx, eventId, registrationId)
      );
      if (!attendee) {
        sendJson(res, 404, { error: 'Registration not found in the active workspace.', code: 'REGISTRATION_NOT_FOUND' });
        return true;
      }
      const { ticketCode: _revokedTicketCode, ...safeAttendee } = attendee;
      auditLog?.('events.attendee_cancelled', actor, { eventId, registrationId });
      broadcast?.('events.registration.cancelled', { eventId, registrationId });
      sendJson(res, 200, { success: true, attendee: safeAttendee });
      return true;
    } catch (error) {
      const code = error?.code || 'EVENT_REGISTRATION_CANCEL_FAILED';
      const status = code === 'EVENT_REGISTRATION_NOT_CANCELLABLE' ? 409 : code === 'FORBIDDEN' ? 403 : 500;
      sendJson(res, status, { error: error.message || 'Registration could not be cancelled.', code });
      return true;
    }
  }

  const eventMatch = pathname.match(/^\/api\/events\/([a-f0-9-]{36})(?:\/(publish|cancel|attendees|check-in))?$/i);
  if (!eventMatch) {
    sendJson(res, 404, { error: 'Event endpoint not found.', code: 'EVENT_ROUTE_NOT_FOUND' });
    return true;
  }
  const eventId = eventMatch[1];
  const action = eventMatch[2] || null;

  if (method === 'GET' && !action) {
    if (!canReadEvents(actor)) {
      sendJson(res, 403, { error: 'Events read permission required.', code: 'FORBIDDEN' });
      return true;
    }
    const event = await runInTenantTx(pgPool, tenantCtx, tx => eventsRepo.getEvent(tx, eventId));
    sendJson(res, event ? 200 : 404, event ? { event } : { error: 'Event not found.', code: 'EVENT_NOT_FOUND' });
    return true;
  }

  if (method === 'POST' && (action === 'publish' || action === 'cancel')) {
    if (!canWriteEvents(actor)) {
      sendJson(res, 403, { error: 'Events management permission required.', code: 'FORBIDDEN' });
      return true;
    }
    try {
      const status = action === 'publish' ? 'published' : 'cancelled';
      const event = await runInTenantTx(pgPool, tenantCtx, tx => eventsRepo.setEventStatus(tx, eventId, status));
      if (!event) {
        sendJson(res, 404, { error: 'Event not found.', code: 'EVENT_NOT_FOUND' });
        return true;
      }
      auditLog?.('events.' + status, actor, { eventId, slug: event.slug });
      broadcast?.('events.updated', { eventId, status });
      sendJson(res, 200, { event });
      return true;
    } catch (error) {
      sendJson(res, 409, { error: error.message || 'Event could not be published.', code: error.code || 'EVENT_SLUG_UNAVAILABLE' });
      return true;
    }
  }

  if (method === 'GET' && action === 'attendees') {
    if (!canReadEvents(actor)) {
      sendJson(res, 403, { error: 'Events read permission required.', code: 'FORBIDDEN' });
      return true;
    }
    const attendees = await runInTenantTx(pgPool, tenantCtx, tx => eventsRepo.listAttendees(tx, eventId));
    sendJson(res, 200, { attendees });
    return true;
  }

  if (method === 'POST' && action === 'check-in') {
    if (!checkActorPermission(actor, 'events:checkin', ['events:write'])) {
      sendJson(res, 403, { error: 'Event check-in permission required.', code: 'FORBIDDEN' });
      return true;
    }
    const body = await readBody(req);
    try {
      const attendee = await runInTenantTx(pgPool, tenantCtx, tx => eventsRepo.checkIn(tx, eventId, {
        registrationId: body?.registrationId || null,
        ticketCode: body?.ticketCode || null
      }));
      auditLog?.('events.attendee_checked_in', actor, { eventId, registrationId: attendee.id });
      broadcast?.('events.attendee.checked_in', { eventId, registrationId: attendee.id });
      sendJson(res, 200, { success: true, attendee });
      return true;
    } catch (error) {
      const code = error?.code || 'EVENT_CHECK_IN_FAILED';
      sendJson(res, errorStatus(code), { error: error.message || 'Check-in failed.', code });
      return true;
    }
  }

  sendJson(res, 405, { error: 'Method not allowed.' });
  return true;
}
