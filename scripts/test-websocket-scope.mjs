import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveWebSocketClientScope,
  resolveWebSocketEventScope,
  canDeliverWebSocketEvent,
  isAllowedWebSocketOrigin
} from '../apps/api/websocket-scope.mjs';

const agencyA = {
  user: { id: 'user-a' },
  agency: { id: 'agency-a' },
  membership: { status: 'active' },
  locations: [
    { id: 'location-a1', agencyId: 'agency-a', status: 'active' },
    { id: 'location-a2', agencyId: 'agency-a', status: 'active' }
  ]
};

test('unauthenticated WebSocket clients cannot obtain a tenant scope', () => {
  assert.equal(resolveWebSocketClientScope(null, 'location-a1'), null);
});

test('authenticated clients may select an active location in their own agency', () => {
  assert.deepEqual(resolveWebSocketClientScope(agencyA, 'location-a1'), {
    agencyId: 'agency-a',
    locationId: 'location-a1'
  });
});

test('clients cannot subscribe to a location belonging to another agency', () => {
  const actor = {
    ...agencyA,
    locations: [
      ...agencyA.locations,
      { id: 'location-b1', agencyId: 'agency-b', status: 'active' }
    ]
  };
  assert.equal(resolveWebSocketClientScope(actor, 'location-b1'), null);
});

test('clients cannot subscribe to a different location in their own agency', () => {
  const first = resolveWebSocketClientScope(agencyA, 'location-a1');
  const second = resolveWebSocketClientScope(agencyA, 'location-a2');
  assert.equal(canDeliverWebSocketEvent(first, second), false);
});

test('events are delivered only to the exact agency and location', () => {
  const client = resolveWebSocketClientScope(agencyA, 'location-a1');
  assert.equal(
    canDeliverWebSocketEvent(client, { agencyId: 'agency-a', locationId: 'location-a1' }),
    true
  );
  assert.equal(
    canDeliverWebSocketEvent(client, { agencyId: 'agency-b', locationId: 'location-a1' }),
    false
  );
  assert.equal(
    canDeliverWebSocketEvent(client, { agencyId: 'agency-a', locationId: 'location-a2' }),
    false
  );
});

test('events without tenant and location identifiers are dropped', () => {
  assert.equal(resolveWebSocketEventScope({ event: 'unscoped' }), null);
  assert.equal(resolveWebSocketEventScope({ agencyId: 'agency-a' }), null);
});

test('production WebSocket origin must exactly match the configured HTTPS origin', () => {
  assert.equal(isAllowedWebSocketOrigin('https://operza.example', 'https://operza.example', true), true);
  assert.equal(isAllowedWebSocketOrigin('https://attacker.example', 'https://operza.example', true), false);
  assert.equal(isAllowedWebSocketOrigin('http://operza.example', 'https://operza.example', true), false);
  assert.equal(isAllowedWebSocketOrigin('https://operza.example', '', true), false);
  assert.equal(isAllowedWebSocketOrigin('https://operza.example', 'not a url', true), false);
});

test('development origin policy does not bypass session or location authorization', () => {
  assert.equal(isAllowedWebSocketOrigin('http://localhost:5173', '', false), true);
  assert.equal(resolveWebSocketClientScope(null, 'location-a1'), null);
});
