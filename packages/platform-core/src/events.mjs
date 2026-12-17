const MAX_TICKETS_PER_EVENT = 12;

export function slugifyEventName(value) {
  return String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function parseDate(value) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function isValidTimezone(value) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value || 'UTC' });
    return true;
  } catch {
    return false;
  }
}

export function validateEventInput(input = {}) {
  const errors = [];
  const name = String(input.name || '').trim();
  if (name.length < 3 || name.length > 120) errors.push({ field: 'name', code: 'INVALID_EVENT_NAME', message: 'Event name must contain 3–120 characters.' });

  const startsAt = parseDate(input.startsAt);
  const endsAt = parseDate(input.endsAt);
  if (!startsAt) errors.push({ field: 'startsAt', code: 'INVALID_START_TIME', message: 'Provide a valid event start date and time.' });
  if (!endsAt) errors.push({ field: 'endsAt', code: 'INVALID_END_TIME', message: 'Provide a valid event end date and time.' });
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
    errors.push({ field: 'endsAt', code: 'EVENT_END_BEFORE_START', message: 'Event end must be after its start.' });
  }

  const timezone = String(input.timezone || 'UTC').trim();
  if (!isValidTimezone(timezone)) errors.push({ field: 'timezone', code: 'INVALID_TIMEZONE', message: 'Select a valid IANA time zone.' });

  const capacity = input.capacity == null || input.capacity === '' ? null : Number(input.capacity);
  if (capacity !== null && (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 1_000_000)) {
    errors.push({ field: 'capacity', code: 'INVALID_EVENT_CAPACITY', message: 'Capacity must be a positive whole number.' });
  }

  const description = String(input.description || '').trim();
  if (description.length > 5_000) errors.push({ field: 'description', code: 'EVENT_DESCRIPTION_TOO_LONG', message: 'Description must be 5,000 characters or fewer.' });

  const slug = slugifyEventName(input.slug || name);
  if (!slug) errors.push({ field: 'slug', code: 'INVALID_EVENT_SLUG', message: 'Provide an event name that can form a public URL.' });

  const ticketTypesInput = Array.isArray(input.ticketTypes) && input.ticketTypes.length
    ? input.ticketTypes
    : [{ name: 'General admission', priceMinor: 0, currency: input.currency || 'USD' }];
  if (ticketTypesInput.length > MAX_TICKETS_PER_EVENT) {
    errors.push({ field: 'ticketTypes', code: 'TOO_MANY_TICKET_TYPES', message: 'An event can have at most 12 ticket types.' });
  }
  const ticketTypes = ticketTypesInput.slice(0, MAX_TICKETS_PER_EVENT).map((item, index) => {
    const ticketName = String(item?.name || '').trim();
    const priceMinor = Number(item?.priceMinor ?? 0);
    const ticketCapacity = item?.capacity == null || item.capacity === '' ? null : Number(item.capacity);
    if (!ticketName || ticketName.length > 80) errors.push({ field: 'ticketTypes.' + index + '.name', code: 'INVALID_TICKET_NAME', message: 'Ticket names must contain 1–80 characters.' });
    if (!Number.isSafeInteger(priceMinor) || priceMinor < 0 || priceMinor > 100_000_000_000) errors.push({ field: 'ticketTypes.' + index + '.priceMinor', code: 'INVALID_TICKET_PRICE', message: 'Ticket price must be a non-negative integer in minor currency units.' });
    if (ticketCapacity !== null && (!Number.isSafeInteger(ticketCapacity) || ticketCapacity < 1 || ticketCapacity > 1_000_000)) errors.push({ field: 'ticketTypes.' + index + '.capacity', code: 'INVALID_TICKET_CAPACITY', message: 'Ticket capacity must be a positive whole number.' });
    return {
      name: ticketName,
      priceMinor: Number.isSafeInteger(priceMinor) && priceMinor >= 0 ? priceMinor : 0,
      currency: String(item?.currency || input.currency || 'USD').trim().toUpperCase(),
      capacity: Number.isSafeInteger(ticketCapacity) && ticketCapacity > 0 ? ticketCapacity : null
    };
  });

  const currency = String(input.currency || 'USD').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) errors.push({ field: 'currency', code: 'INVALID_CURRENCY', message: 'Currency must be an ISO 4217 three-letter code.' });

  if (errors.length) return { valid: false, errors };
  return {
    valid: true,
    value: {
      name,
      description,
      slug,
      startsAt,
      endsAt,
      timezone,
      venueName: String(input.venueName || '').trim().slice(0, 160),
      venueAddress: String(input.venueAddress || '').trim().slice(0, 500),
      onlineUrl: String(input.onlineUrl || '').trim().slice(0, 500),
      capacity,
      currency,
      ticketTypes,
      status: 'draft'
    }
  };
}

export function validateEventRegistration(input = {}) {
  const name = String(input.attendeeName || '').trim();
  const email = String(input.email || '').trim().toLowerCase();
  const ticketTypeId = String(input.ticketTypeId || '').trim();
  const errors = [];
  if (name.length < 2 || name.length > 160) errors.push({ field: 'attendeeName', code: 'INVALID_ATTENDEE_NAME', message: 'Enter the attendee name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) errors.push({ field: 'email', code: 'INVALID_ATTENDEE_EMAIL', message: 'Enter a valid email address.' });
  if (!ticketTypeId || ticketTypeId.length > 120) errors.push({ field: 'ticketTypeId', code: 'INVALID_TICKET_TYPE', message: 'Select a valid ticket type.' });
  const answers = input.answers && typeof input.answers === 'object' && !Array.isArray(input.answers) ? input.answers : {};
  if (JSON.stringify(answers).length > 16_384) errors.push({ field: 'answers', code: 'REGISTRATION_ANSWERS_TOO_LARGE', message: 'Registration answers exceed 16 KB.' });
  if (errors.length) return { valid: false, errors };
  return {
    valid: true,
    value: {
      attendeeName: name,
      email,
      phone: String(input.phone || '').trim().slice(0, 40),
      ticketTypeId,
      answers
    }
  };
}
