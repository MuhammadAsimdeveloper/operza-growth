import { verify as verifySignature } from 'node:crypto';

export function verifySendGridEventSignature({
  rawBody,
  signature,
  timestamp,
  publicKey
} = {}) {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    return { valid: false, code: 'SENDGRID_RAW_BODY_REQUIRED' };
  }
  if (!String(signature || '').trim() || !String(timestamp || '').trim()) {
    return { valid: false, code: 'SENDGRID_SIGNATURE_HEADERS_REQUIRED' };
  }
  const publicKeyText = String(publicKey || '').trim();
  if (!publicKeyText) {
    return { valid: false, code: 'SENDGRID_PUBLIC_KEY_UNCONFIGURED' };
  }

  try {
    let verificationKey;
    if (publicKeyText.includes('BEGIN PUBLIC KEY')) {
      verificationKey = publicKeyText;
    } else {
      // SendGrid's API/helper returns an SPKI public key encoded as base64 DER.
      // Reject malformed/non-canonical base64 rather than passing arbitrary input to crypto.
      const encodedKey = publicKeyText.replace(/\\s+/g, '');
      const derKey = Buffer.from(encodedKey, 'base64');
      const canonical = derKey.toString('base64').replace(/=+$/, '');
      if (derKey.length === 0 || canonical !== encodedKey.replace(/=+$/, '')) {
        return { valid: false, code: 'SENDGRID_PUBLIC_KEY_INVALID' };
      }
      verificationKey = { key: derKey, format: 'der', type: 'spki' };
    }

    const signatureBytes = Buffer.from(String(signature).trim(), 'base64');
    if (!signatureBytes.length) return { valid: false, code: 'SENDGRID_SIGNATURE_INVALID' };
    const signedPayload = Buffer.concat([Buffer.from(String(timestamp), 'utf8'), rawBody]);
    const valid = verifySignature('sha256', signedPayload, verificationKey, signatureBytes);
    return valid
      ? { valid: true }
      : { valid: false, code: 'SENDGRID_SIGNATURE_INVALID' };
  } catch {
    return { valid: false, code: 'SENDGRID_SIGNATURE_INVALID' };
  }
}

export function normaliseSendGridEvent(input = {}) {
  const eventType = String(input.event || '').trim().toLowerCase();
  const providerEventId = String(input.sg_event_id || '').trim();
  const providerMessageId = String(input.sg_message_id || '').trim();
  const timestamp = Number(input.timestamp);
  const email = String(input.email || '').trim().toLowerCase();
  const customArgs = input.custom_args && typeof input.custom_args === 'object'
    ? input.custom_args
    : input.unique_args && typeof input.unique_args === 'object'
      ? input.unique_args
      : {};

  const tenantId = String(customArgs.operza_agency_id || customArgs.agency_id || '');
  const locationId = String(customArgs.operza_location_id || customArgs.location_id || '');
  const contactId = String(customArgs.operza_contact_id || customArgs.contact_id || '');
  const messageId = String(customArgs.operza_message_id || customArgs.message_id || '');

  return {
    providerEventId: providerEventId || null,
    providerMessageId: providerMessageId.slice(0, 255) || null,
    eventType: eventType.slice(0, 60),
    bounceType: eventType === 'bounce'
      ? (String(input.type || '').toLowerCase() === 'bounce'
          ? 'hard'
          : String(input.type || '').toLowerCase() === 'blocked'
            ? 'soft'
            : 'unknown')
      : null,
    timestamp: Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null,
    email,
    tenantId,
    locationId,
    contactId,
    messageId,
    correlated: /^[a-f0-9-]{36}$/i.test(tenantId) &&
      /^[a-f0-9-]{36}$/i.test(locationId) &&
      (Boolean(providerMessageId) || /^[a-f0-9-]{36}$/i.test(messageId))
  };
}
