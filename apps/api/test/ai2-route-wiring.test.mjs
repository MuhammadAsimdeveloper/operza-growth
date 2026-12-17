import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleAi2Routes } from '../routes/ai2.mjs';

function context(method, pathname, body = {}) {
  const result = { status: null, body: null };
  return {
    result,
    ctx: {
      method,
      pathname,
      actor: { user: { id: 'user-1' } },
      agency: { id: 'agency-1' },
      activeLocation: { id: 'location-1' },
      pgPool: null,
      readBody: async () => body,
      sendJson(_res, status, payload) {
        result.status = status;
        result.body = payload;
      },
      auditLog() {},
    },
  };
}

test('AI v2 agent reads report when durable PostgreSQL storage is unavailable', async () => {
  const { ctx, result } = context('GET', '/api/ai/v2/agents');
  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.agents, []);
  assert.equal(result.body.persistence.available, false);
  assert.equal(result.body.persistence.mode, 'json');
});

test('AI v2 agent writes fail closed when PostgreSQL persistence is unavailable', async () => {
  const { ctx, result } = context('POST', '/api/ai/v2/agents', { name: 'Support agent' });
  assert.equal(await handleAi2Routes({}, {}, ctx), true);
  assert.equal(result.status, 503);
  assert.equal(result.body.code, 'AI_STUDIO_STORAGE_UNAVAILABLE');
});

test('AI v2 run and memory writes fail closed without durable storage', async () => {
  for (const pathname of ['/api/ai/v2/runs', '/api/ai/v2/memories']) {
    const { ctx, result } = context('POST', pathname, { content: 'consented note' });
    assert.equal(await handleAi2Routes({}, {}, ctx), true);
    assert.equal(result.status, 503, pathname);
    assert.equal(result.body.code, 'AI_STUDIO_STORAGE_UNAVAILABLE', pathname);
  }
});

test('AI v2 route is registered by the main API server', async () => {
  const source = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(source, /import \{ handleAi2Routes \} from '\.\/routes\/ai2\.mjs'/);
  assert.match(source, /handleAi2Routes\(req, res/);
});
