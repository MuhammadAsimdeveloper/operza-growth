import { randomUUID } from 'node:crypto';

function mapEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    agencyId: row.agency_id,
    locationId: row.location_id,
    name: row.name,
    description: row.description || '',
    slug: row.slug,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timezone: row.timezone,
    venueName: row.venue_name || '',
    venueAddress: row.venue_address || '',
    onlineUrl: row.online_url || '',
    capacity: row.capacity == null ? null : Number(row.capacity),
    currency: row.currency,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    registrations: Number(row.registration_count || 0)
  };
}

function mapTicket(row) {
  return {
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    priceMinor: Number(row.price_minor),
    currency: row.currency,
    capacity: row.capacity == null ? null : Number(row.capacity),
    status: row.status
  };
}

function mapRegistration(row) {
  if (!row) return null;
  return {
    id: row.id,
    eventId: row.event_id,
    ticketTypeId: row.ticket_type_id,
    attendeeName: row.attendee_name,
    email: row.attendee_email,
    phone: row.attendee_phone || '',
    ticketCode: row.ticket_code,
    status: row.status,
    answers: row.answers || {},
    registeredAt: row.registered_at,
    checkedInAt: row.checked_in_at,
    holdExpiresAt: row.hold_expires_at
  };
}

export function createEventsRepository() {
  async function getTicketTypes(tx, eventId, { includeInactive = false } = {}) {
    const result = await tx.query(
      `SELECT id, event_id, name, price_minor, currency, capacity, status
       FROM event_ticket_types
       WHERE agency_id = $1 AND location_id = $2 AND event_id = $3
         ${includeInactive ? '' : "AND status = 'active'"}
       ORDER BY created_at ASC`,
      [tx.agencyId, tx.locationId, eventId]
    );
    return result.rows.map(mapTicket);
  }

  async function getEvent(tx, eventId, { lock = false } = {}) {
    if (!eventId) return null;
    const result = await tx.query(
      `SELECT e.*,
         (SELECT count(*) FROM event_registrations r
          WHERE r.agency_id = e.agency_id AND r.location_id = e.location_id
            AND r.event_id = e.id
            AND (r.status IN ('registered', 'checked_in')
              OR (r.status = 'pending_payment' AND r.hold_expires_at > now()))
         ) AS registration_count
       FROM events e
       WHERE e.agency_id = $1 AND e.location_id = $2 AND e.id = $3
       ${lock ? 'FOR UPDATE' : ''}`,
      [tx.agencyId, tx.locationId, eventId]
    );
    const event = mapEvent(result.rows[0]);
    if (!event) return null;
    event.ticketTypes = await getTicketTypes(tx, eventId, { includeInactive: true });
    return event;
  }

  return {
    async listEvents(tx, { limit = 100 } = {}) {
      const result = await tx.query(
        `SELECT e.*,
          (SELECT count(*) FROM event_registrations r
           WHERE r.agency_id = e.agency_id AND r.location_id = e.location_id
             AND r.event_id = e.id
             AND (r.status IN ('registered', 'checked_in')
               OR (r.status = 'pending_payment' AND r.hold_expires_at > now()))
          ) AS registration_count
         FROM events e
         WHERE e.agency_id = $1 AND e.location_id = $2
         ORDER BY e.starts_at DESC
         LIMIT $3`,
        [tx.agencyId, tx.locationId, Math.min(250, Math.max(1, Number(limit) || 100))]
      );
      const rows = [];
      for (const row of result.rows) {
        const event = mapEvent(row);
        event.ticketTypes = await getTicketTypes(tx, event.id, { includeInactive: true });
        rows.push(event);
      }
      return rows;
    },

    getEvent,

    async createEvent(tx, input, { createdBy = null } = {}) {
      const eventId = randomUUID();
      const inserted = await tx.query(
        `INSERT INTO events (
          id, agency_id, location_id, name, description, slug, starts_at, ends_at,
          timezone, venue_name, venue_address, online_url, capacity, currency, status, created_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'draft', $15)
        RETURNING *`,
        [
          eventId, tx.agencyId, tx.locationId, input.name, input.description, input.slug,
          input.startsAt, input.endsAt, input.timezone, input.venueName, input.venueAddress,
          input.onlineUrl, input.capacity, input.currency, createdBy
        ]
      );
      for (const ticket of input.ticketTypes || []) {
        await tx.query(
          `INSERT INTO event_ticket_types (
            id, agency_id, location_id, event_id, name, price_minor, currency, capacity
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            randomUUID(), tx.agencyId, tx.locationId, eventId, ticket.name,
            ticket.priceMinor, ticket.currency, ticket.capacity
          ]
        );
      }
      return getEvent(tx, inserted.rows[0].id);
    },

    async updateEvent(tx, eventId, patch) {
      const existing = await getEvent(tx, eventId, { lock: true });
      if (!existing) return null;
      const result = await tx.query(
        `UPDATE events SET
          name = $4, description = $5, starts_at = $6, ends_at = $7, timezone = $8,
          venue_name = $9, venue_address = $10, online_url = $11, capacity = $12,
          updated_at = now()
         WHERE agency_id = $1 AND location_id = $2 AND id = $3
         RETURNING *`,
        [
          tx.agencyId, tx.locationId, eventId,
          patch.name ?? existing.name,
          patch.description ?? existing.description,
          patch.startsAt ?? existing.startsAt,
          patch.endsAt ?? existing.endsAt,
          patch.timezone ?? existing.timezone,
          patch.venueName ?? existing.venueName,
          patch.venueAddress ?? existing.venueAddress,
          patch.onlineUrl ?? existing.onlineUrl,
          patch.capacity ?? existing.capacity
        ]
      );
      const event = mapEvent(result.rows[0]);
      event.ticketTypes = existing.ticketTypes;
      return event;
    },

    async setEventStatus(tx, eventId, status) {
      const result = await tx.query(
        `UPDATE events SET status = $4, updated_at = now()
         WHERE agency_id = $1 AND location_id = $2 AND id = $3
         RETURNING *`,
        [tx.agencyId, tx.locationId, eventId, status]
      );
      if (!result.rows[0]) return null;
      if (status === 'published') {
        const publicIndex = await tx.query(
          `INSERT INTO event_public_index (slug, agency_id, location_id, event_id)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (slug) DO NOTHING
           RETURNING event_id`,
          [result.rows[0].slug, tx.agencyId, tx.locationId, eventId]
        );
        if (!publicIndex.rows.length) {
          const existing = await tx.query(
            'SELECT event_id FROM event_public_index WHERE slug = $1 LIMIT 1',
            [result.rows[0].slug]
          );
          if (existing.rows[0]?.event_id !== eventId) {
            throw Object.assign(new Error('This public event URL is already in use.'), { code: 'EVENT_SLUG_TAKEN' });
          }
        }
      } else {
        await tx.query(
          'DELETE FROM event_public_index WHERE agency_id = $1 AND location_id = $2 AND event_id = $3',
          [tx.agencyId, tx.locationId, eventId]
        );
      }
      return getEvent(tx, eventId);
    },

    async getPublicScope(pool, slug) {
      const result = await pool.query(
        `SELECT agency_id, location_id, event_id
         FROM event_public_index WHERE slug = $1 LIMIT 1`,
        [slug]
      );
      return result.rows[0] || null;
    },

    async getPublicEvent(tx, eventId) {
      const event = await getEvent(tx, eventId);
      if (!event || event.status !== 'published') return null;
      event.ticketTypes = event.ticketTypes.filter((ticket) => ticket.status === 'active');
      delete event.agencyId;
      delete event.locationId;
      return event;
    },

    async registerAttendee(tx, eventId, input, idempotencyKey, cancellationTokenHash = null) {
      const eventResult = await tx.query(
        `SELECT * FROM events
         WHERE agency_id = $1 AND location_id = $2 AND id = $3
         FOR UPDATE`,
        [tx.agencyId, tx.locationId, eventId]
      );
      const event = eventResult.rows[0];
      if (!event || event.status !== 'published') {
        throw Object.assign(new Error('Event is not available for registration.'), { code: 'EVENT_NOT_AVAILABLE' });
      }

      if (idempotencyKey) {
        const existing = await tx.query(
          `SELECT * FROM event_registrations
           WHERE agency_id = $1 AND location_id = $2 AND event_id = $3 AND idempotency_key = $4
           LIMIT 1`,
          [tx.agencyId, tx.locationId, eventId, idempotencyKey]
        );
        if (existing.rows[0]) {
          const registration = mapRegistration(existing.rows[0]);
          const paymentRequired = registration.status === 'pending_payment';
          if (paymentRequired) delete registration.ticketCode;
          return { deduplicated: true, registration, paymentRequired };
        }
      }

      const ticketResult = await tx.query(
        `SELECT * FROM event_ticket_types
         WHERE agency_id = $1 AND location_id = $2 AND event_id = $3 AND id = $4 AND status = 'active'
         FOR UPDATE`,
        [tx.agencyId, tx.locationId, eventId, input.ticketTypeId]
      );
      const ticket = ticketResult.rows[0];
      if (!ticket) throw Object.assign(new Error('Selected ticket type is unavailable.'), { code: 'TICKET_TYPE_UNAVAILABLE' });

      await tx.query(
        `UPDATE event_registrations SET status = 'cancelled'
         WHERE agency_id = $1 AND location_id = $2 AND event_id = $3
           AND status = 'pending_payment' AND hold_expires_at <= now()`,
        [tx.agencyId, tx.locationId, eventId]
      );

      const eventCount = await tx.query(
        `SELECT count(*)::int AS count FROM event_registrations
         WHERE agency_id = $1 AND location_id = $2 AND event_id = $3
           AND status IN ('registered', 'checked_in', 'pending_payment')`,
        [tx.agencyId, tx.locationId, eventId]
      );
      if (event.capacity != null && Number(eventCount.rows[0]?.count || 0) >= Number(event.capacity)) {
        throw Object.assign(new Error('This event has reached its registration capacity.'), { code: 'EVENT_SOLD_OUT' });
      }

      const ticketCount = await tx.query(
        `SELECT count(*)::int AS count FROM event_registrations
         WHERE agency_id = $1 AND location_id = $2 AND event_id = $3 AND ticket_type_id = $4
           AND status IN ('registered', 'checked_in', 'pending_payment')`,
        [tx.agencyId, tx.locationId, eventId, input.ticketTypeId]
      );
      if (ticket.capacity != null && Number(ticketCount.rows[0]?.count || 0) >= Number(ticket.capacity)) {
        throw Object.assign(new Error('This ticket type has sold out.'), { code: 'TICKET_SOLD_OUT' });
      }

      const duplicate = await tx.query(
        `SELECT id FROM event_registrations
         WHERE agency_id = $1 AND location_id = $2 AND event_id = $3
           AND lower(attendee_email) = $4
           AND status IN ('registered', 'checked_in', 'pending_payment')
         LIMIT 1`,
        [tx.agencyId, tx.locationId, eventId, input.email]
      );
      if (duplicate.rows.length) {
        throw Object.assign(new Error('This email already has an active registration for the event.'), { code: 'DUPLICATE_EVENT_REGISTRATION' });
      }

      const paid = Number(ticket.price_minor) > 0;
      const inserted = await tx.query(
        `INSERT INTO event_registrations (
          id, agency_id, location_id, event_id, ticket_type_id, attendee_name,
          attendee_email, attendee_phone, answers, ticket_code, status,
          idempotency_key, cancellation_token_hash, hold_expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13,
          CASE WHEN $11 = 'pending_payment' THEN now() + interval '20 minutes' ELSE NULL END)
        RETURNING *`,
        [
          randomUUID(), tx.agencyId, tx.locationId, eventId, input.ticketTypeId,
          input.attendeeName, input.email, input.phone,
          JSON.stringify(input.answers || {}), randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase(),
          paid ? 'pending_payment' : 'registered', idempotencyKey || null,
          cancellationTokenHash
        ]
      );
      const registration = mapRegistration(inserted.rows[0]);
      if (paid) delete registration.ticketCode;
      return { deduplicated: false, registration, paymentRequired: paid, amountMinor: Number(ticket.price_minor), currency: ticket.currency };
    },

    async listAttendees(tx, eventId, { limit = 250 } = {}) {
      const result = await tx.query(
        `SELECT * FROM event_registrations
         WHERE agency_id = $1 AND location_id = $2 AND event_id = $3
         ORDER BY registered_at DESC LIMIT $4`,
        [tx.agencyId, tx.locationId, eventId, Math.min(1000, Math.max(1, Number(limit) || 250))]
      );
      return result.rows.map(mapRegistration);
    },

    async cancelAttendeeByToken(tx, eventId, cancellationTokenHash) {
      if (!eventId || !/^[a-f0-9]{64}$/i.test(String(cancellationTokenHash || ''))) {
        return null;
      }
      const result = await tx.query(
        `UPDATE event_registrations
         SET status='cancelled', cancellation_token_hash=NULL
         WHERE agency_id=$1 AND location_id=$2 AND event_id=$3
           AND cancellation_token_hash=$4
           AND status IN ('registered', 'pending_payment')
         RETURNING *`,
        [tx.agencyId, tx.locationId, eventId, cancellationTokenHash]
      );
      return result.rows[0] ? mapRegistration(result.rows[0]) : null;
    },

    async cancelAttendee(tx, eventId, registrationId) {
      if (!registrationId) {
        throw Object.assign(new Error('Registration ID is required.'), { code: 'REGISTRATION_ID_REQUIRED' });
      }
      const result = await tx.query(
        `UPDATE event_registrations
         SET status = 'cancelled'
         WHERE agency_id = $1 AND location_id = $2 AND event_id = $3
           AND id::text = $4
           AND status IN ('registered', 'pending_payment')
         RETURNING *`,
        [tx.agencyId, tx.locationId, eventId, registrationId]
      );
      if (result.rows[0]) return mapRegistration(result.rows[0]);

      const existing = await tx.query(
        `SELECT status FROM event_registrations
         WHERE agency_id = $1 AND location_id = $2 AND event_id = $3 AND id::text = $4
         LIMIT 1`,
        [tx.agencyId, tx.locationId, eventId, registrationId]
      );
      if (!existing.rows[0]) return null;
      throw Object.assign(new Error('Only active or unpaid registrations can be cancelled. Checked-in registrations cannot be cancelled here.'), {
        code: 'EVENT_REGISTRATION_NOT_CANCELLABLE'
      });
    },

    async checkIn(tx, eventId, { registrationId = null, ticketCode = null } = {}) {
      if (!registrationId && !ticketCode) {
        throw Object.assign(new Error('Registration ID or ticket code is required.'), { code: 'CHECK_IN_REFERENCE_REQUIRED' });
      }
      const result = await tx.query(
        `UPDATE event_registrations
         SET status = 'checked_in', checked_in_at = now()
         WHERE agency_id = $1 AND location_id = $2 AND event_id = $3
           AND status = 'registered'
           AND (($4::text IS NOT NULL AND id::text = $4::text) OR ($5::text IS NOT NULL AND ticket_code = $5::text))
         RETURNING *`,
        [tx.agencyId, tx.locationId, eventId, registrationId, ticketCode]
      );
      if (!result.rows[0]) {
        const exists = await tx.query(
          `SELECT status FROM event_registrations
           WHERE agency_id = $1 AND location_id = $2 AND event_id = $3
             AND (($4::text IS NOT NULL AND id::text = $4::text) OR ($5::text IS NOT NULL AND ticket_code = $5::text))
           LIMIT 1`,
          [tx.agencyId, tx.locationId, eventId, registrationId, ticketCode]
        );
        if (exists.rows[0]?.status === 'checked_in') {
          throw Object.assign(new Error('Attendee has already checked in.'), { code: 'ATTENDEE_ALREADY_CHECKED_IN' });
        }
        throw Object.assign(new Error('Registration was not found or is not eligible for check-in.'), { code: 'REGISTRATION_NOT_CHECK_IN_ELIGIBLE' });
      }
      return mapRegistration(result.rows[0]);
    }
  };
}
