/**
 * WebSocket tenant boundary helpers.
 *
 * getActor() authenticates the session cookie before these helpers are called.
 * A client must then select an active location belonging to that same agency.
 */
export function resolveWebSocketClientScope(actor, requestedLocationId) {
  const agencyId = actor?.agency?.id;
  if (!agencyId || !actor?.user?.id || actor?.membership?.status !== 'active') return null;
  if (typeof requestedLocationId !== 'string' || requestedLocationId.length === 0) return null;

  const location = (Array.isArray(actor.locations) ? actor.locations : []).find(
    (candidate) =>
      candidate?.id === requestedLocationId &&
      candidate?.agencyId === agencyId &&
      candidate?.status === 'active'
  );
  if (!location) return null;

  return Object.freeze({ agencyId, locationId: location.id });
}

export function resolveWebSocketEventScope(data, override = null) {
  const agencyId = override?.agency?.id ?? override?.agencyId ?? data?.agencyId;
  const locationId = override?.activeLocation?.id ?? override?.locationId ?? data?.locationId;
  if (typeof agencyId !== 'string' || !agencyId || typeof locationId !== 'string' || !locationId) {
    return null;
  }
  return Object.freeze({ agencyId, locationId });
}

export function canDeliverWebSocketEvent(clientScope, eventScope) {
  return Boolean(
    clientScope?.agencyId &&
    clientScope?.locationId &&
    eventScope?.agencyId &&
    eventScope?.locationId &&
    clientScope.agencyId === eventScope.agencyId &&
    clientScope.locationId === eventScope.locationId
  );
}

/**
 * Production WebSocket connections accept only the configured HTTPS origin.
 * Development remains usable on localhost, but authentication and location
 * authorization are still required by resolveWebSocketClientScope().
 */
export function isAllowedWebSocketOrigin(origin, publicBaseUrl, isProduction) {
  if (!isProduction) return true;
  if (typeof origin !== 'string' || !origin || typeof publicBaseUrl !== 'string' || !publicBaseUrl) {
    return false;
  }
  try {
    const expected = new URL(publicBaseUrl);
    return expected.protocol === 'https:' && origin === expected.origin;
  } catch {
    return false;
  }
}
