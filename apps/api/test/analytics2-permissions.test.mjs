import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAnalytics2Routes } from '../routes/analytics2.mjs';

function makeContext(method, pathname, actor, body = {}) {
  const result = { status: null, body: null };
  const url = new URL(pathname, 'http://localhost');
  return {
    result,
    ctx: {
      method,
      pathname: url.pathname,
      url,
      actor,
      agency: { id: 'agency-1' },
      activeLocation: { id: 'location-1' },
      pgPool: null,
      state: {},
      readBody: async () => body,
      sendJson(_res, status, payload) {
        result.status = status;
        result.body = payload;
      }
    }
  };
}

const viewer = {
  user: { id: 'viewer-1', role: 'viewer' },
  membership: { role: 'viewer', status: 'active' },
  permissions: ['contacts:read']
};

const owner = {
  user: { id: 'owner-1', role: 'owner' },
  membership: { role: 'owner', status: 'active' },
  permissions: ['*']
};

test('Analytics 2.0 requires report-read permission even in local fallback mode', async () => {
  const { ctx, result } = makeContext('GET', '/api/reports/v2/saved-reports', viewer);
  assert.equal(await handleAnalytics2Routes({}, {}, ctx), true);
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'FORBIDDEN');
});

test('Analytics 2.0 blocks saved report mutations without report management permission', async () => {
  const { ctx, result } = makeContext('POST', '/api/reports/v2/saved-reports', viewer, {
    title: 'Private report',
    dataSource: 'opportunities'
  });
  assert.equal(await handleAnalytics2Routes({}, {}, ctx), true);
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'FORBIDDEN');
});

test('Analytics 2.0 export requires explicit export authority', async () => {
  const reader = {
    user: { id: 'reader-1', role: 'member' },
    membership: { role: 'member', status: 'active' },
    permissions: ['reports:read']
  };
  const { ctx, result } = makeContext('POST', '/api/reports/v2/export', reader, {
    dataSource: 'opportunities',
    dimensions: ['status'],
    measures: ['count'],
    format: 'csv'
  });
  assert.equal(await handleAnalytics2Routes({}, {}, ctx), true);
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'FORBIDDEN');
});

test('Analytics 2.0 permits report reads for an authorised owner and declares missing DB storage', async () => {
  const { ctx, result } = makeContext('GET', '/api/reports/v2/saved-reports', owner);
  assert.equal(await handleAnalytics2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { reports: [] });
});
