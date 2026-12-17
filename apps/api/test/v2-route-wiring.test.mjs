import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('server mounts the tenant-scoped product v2 route modules', async () => {
  const source = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  const routes = [
    'Workflows2',
    'Analytics2',
    'Engagement2',
    'Commerce2',
    'Sites2',
    'Marketplace2',
    'Portal2',
    'Support2'
  ];
  for (const route of routes) {
    assert.match(source, new RegExp('import \\{ handle' + route + 'Routes \\}'));
    assert.match(source, new RegExp('handle' + route + 'Routes'));
  }
  assert.match(source, /readJson: readBody/);
  assert.match(source, /state, saveState, broadcast/);
});
