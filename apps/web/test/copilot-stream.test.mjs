import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSseEvents } from '../src/lib/copilot-stream.mjs';

test('SSE parser retains a frame split across multiple network chunks', () => {
  const first = 'data: {"type":"token","token":"Hello"}\n';
  const second = '\ndata: {"type":"done","completeText":"Hello"}\n\n';
  const partial = extractSseEvents(first);
  assert.equal(partial.events.length, 0);
  assert.equal(partial.remainder, first);
  const completed = extractSseEvents(partial.remainder + second);
  assert.deepEqual(completed.events, [
    { type: 'token', token: 'Hello' },
    { type: 'done', completeText: 'Hello' }
  ]);
  assert.equal(completed.remainder, '');
});

test('SSE parser handles CRLF and multiple events in one network chunk', () => {
  const input = [
    'data: {"type":"token","token":"A"}', '',
    'data: {"type":"token","token":"B"}', '', ''
  ].join('\r\n');
  const parsed = extractSseEvents(input);
  assert.deepEqual(parsed.events, [
    { type: 'token', token: 'A' },
    { type: 'token', token: 'B' }
  ]);
  assert.equal(parsed.remainder, '');
});

test('SSE parser flushes a final event without a trailing blank line', () => {
  const parsed = extractSseEvents('data: {"type":"done","completeText":"finished"}', true);
  assert.deepEqual(parsed.events, [{ type: 'done', completeText: 'finished' }]);
  assert.equal(parsed.remainder, '');
});


test('SSE parser recognises the standard stream terminator', () => {
  const parsed = extractSseEvents('data: [DONE]\\n\\n');
  assert.deepEqual(parsed.events, [{ type: 'done', done: true }]);
});
