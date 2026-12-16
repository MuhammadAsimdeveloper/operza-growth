/**
 * Parse complete Server-Sent Event frames from a buffered response body.
 * Incomplete frames are returned to the caller so arbitrary network chunk
 * boundaries never discard or corrupt Copilot events.
 */
export function extractSseEvents(buffer = '', flush = false) {
  const normalized = String(buffer).replace(/\r\n/g, '\n');
  const frames = normalized.split('\n\n');
  const remainder = flush ? '' : (frames.pop() ?? '');
  const completeFrames = frames;
  if (flush && completeFrames.length === 0 && normalized.trim()) completeFrames.push(normalized);
  const events = [];
  for (const frame of completeFrames) {
    const data = frame
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n')
      .trim();
    if (!data) continue;
    if (data === '[DONE]') {
      events.push({ type: 'done', done: true });
      continue;
    }
    try { events.push(JSON.parse(data)); } catch { /* Ignore malformed frames. */ }
  }
  return { events, remainder };
}
