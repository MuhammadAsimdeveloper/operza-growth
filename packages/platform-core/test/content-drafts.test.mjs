import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseStructuredDraft,
  validateAiSitePageDraft,
  validateAiWorkflowDraft
} from '../src/ai/content-drafts.mjs';

test('AI structured draft parser accepts plain JSON and JSON code fences', () => {
  const plain = parseStructuredDraft('{"title":"Home","sections":[]}');
  const fenced = parseStructuredDraft('```json\n{"title":"Home","sections":[]}\n```');
  assert.equal(plain.title, 'Home');
  assert.deepEqual(fenced, plain);
});

test('AI structured draft parser rejects invalid JSON and credential-bearing fields', () => {
  assert.throws(() => parseStructuredDraft('{invalid'), { code: 'AI_DRAFT_INVALID_JSON' });
  assert.throws(() => parseStructuredDraft({ provider: { api_key: 'secret' } }), { code: 'AI_DRAFT_SECRET_FIELD' });
});

test('AI site page drafts are validated against the live Sites 2.0 schema', () => {
  const valid = validateAiSitePageDraft({
    slug: '/',
    title: 'Home',
    sections: [{ id: 'hero-1', type: 'hero', props: { heading: 'Grow with clarity', subheading: 'A better operating system.' } }]
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.draft.sections.length, 1);

  const invalid = validateAiSitePageDraft({
    slug: '../admin',
    title: 'Bad page',
    sections: [{ id: 'script', type: 'hero', props: { heading: '<script>alert(1)</script>' } }]
  });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.draft, null);
});

test('AI workflow drafts pass through the current workflow graph validator', () => {
  const invalid = validateAiWorkflowDraft({
    trigger: { kind: 'manual' },
    nodes: [{ id: 'n1', kind: 'made_up_node', config: {} }],
    edges: []
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length > 0);
  assert.equal(invalid.draft, null);
});
