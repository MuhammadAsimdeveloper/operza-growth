import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  normaliseSendGridEvent,
  verifySendGridEventSignature
} from '../src/communications/sendgrid-webhook.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
const publicDerBase64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const rawBody = Buffer.from('[{"sg_event_id":"evt-1","sg_message_id":"msg-1","event":"bounce"}]', 'utf8');
const timestamp = '1797500000';
const signature = sign('sha256', Buffer.concat([Buffer.from(timestamp), rawBody]), privateKey).toString('base64');

test('SendGrid event webhook validates the exact timestamp and raw payload bytes', () => {
  assert.deepEqual(verifySendGridEventSignature({
    rawBody, signature, timestamp, publicKey: publicPem
  }), { valid: true });
  assert.equal(verifySendGridEventSignature({
    rawBody: Buffer.from(rawBody.toString() + ' '), signature, timestamp, publicKey: publicPem
  }).valid, false);
});

test('SendGrid event webhook accepts the base64 DER SPKI public key returned by its API', () => {
  assert.deepEqual(verifySendGridEventSignature({
    rawBody, signature, timestamp, publicKey: publicDerBase64
  }), { valid: true });
  assert.equal(verifySendGridEventSignature({
    rawBody, signature, timestamp, publicKey: 'not-a-public-key'
  }).code, 'SENDGRID_PUBLIC_KEY_INVALID');
});

test('SendGrid event webhook fails closed when signature, timestamp, or public key is absent', () => {
  assert.equal(verifySendGridEventSignature({ rawBody, timestamp, publicKey: publicPem }).code, 'SENDGRID_SIGNATURE_HEADERS_REQUIRED');
  assert.equal(verifySendGridEventSignature({ rawBody, signature, publicKey: publicPem }).code, 'SENDGRID_SIGNATURE_HEADERS_REQUIRED');
  assert.equal(verifySendGridEventSignature({ rawBody, signature, timestamp }).code, 'SENDGRID_PUBLIC_KEY_UNCONFIGURED');
});

test('SendGrid event normalization extracts tenant metadata without inferring it from recipient email', () => {
  const valid = normaliseSendGridEvent({
    sg_event_id: 'event-1',
    sg_message_id: 'message-1',
    event: 'spamreport',
    email: ' Person@Example.com ',
    custom_args: {
      operza_agency_id: '11111111-1111-4111-8111-111111111111',
      operza_location_id: '22222222-2222-4222-8222-222222222222',
      operza_contact_id: '33333333-3333-4333-8333-333333333333',
      operza_message_id: '44444444-4444-4444-8444-444444444444'
    }
  });
  assert.equal(valid.correlated, true);
  assert.equal(valid.email, 'person@example.com');
  assert.equal(valid.tenantId, '11111111-1111-4111-8111-111111111111');
  assert.equal(valid.messageId, '44444444-4444-4444-8444-444444444444');

  const tenantMessageOnly = normaliseSendGridEvent({
    sg_event_id: 'event-2',
    event: 'delivered',
    custom_args: {
      operza_agency_id: '11111111-1111-4111-8111-111111111111',
      operza_location_id: '22222222-2222-4222-8222-222222222222',
      operza_message_id: '44444444-4444-4444-8444-444444444444'
    }
  });
  assert.equal(tenantMessageOnly.correlated, true);
  assert.equal(tenantMessageOnly.contactId, '');

  const missingTenant = normaliseSendGridEvent({
    sg_message_id: 'message-1',
    event: 'bounce',
    email: 'person@example.com'
  });
  assert.equal(missingTenant.correlated, false);
  assert.equal(missingTenant.tenantId, '');
});

test('SendGrid normalizer distinguishes permanent hard bounces from temporary blocks', () => {
  const common = {
    sg_event_id: 'bounce-event',
    sg_message_id: 'message-1',
    event: 'bounce',
    email: 'person@example.com',
    custom_args: {
      operza_agency_id: '11111111-1111-4111-8111-111111111111',
      operza_location_id: '22222222-2222-4222-8222-222222222222',
      operza_message_id: '44444444-4444-4444-8444-444444444444'
    }
  };
  assert.equal(normaliseSendGridEvent({ ...common, type: 'bounce' }).bounceType, 'hard');
  assert.equal(normaliseSendGridEvent({ ...common, type: 'blocked' }).bounceType, 'soft');
  assert.equal(normaliseSendGridEvent(common).bounceType, 'unknown');
});
