import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFormSubmission } from '../src/forms-scoring.mjs';

const form = {
  id: 'quiz-1',
  kind: 'quiz',
  fields: [
    { id: 'q1', label: 'First question', type: 'select', required: true, options: ['A', 'B'], points: { A: 2, B: 0 } },
    { id: 'q2', label: 'Follow-up', type: 'select', required: true, options: ['Yes', 'No'], points: { Yes: 3, No: 0 }, showIf: { fieldId: 'q1', equals: 'A' } }
  ],
  completion: { showScore: true, passingScore: 3 }
};

test('quiz scoring is computed on the server from visible, configured answer points', () => {
  const result = evaluateFormSubmission(form, { q1: 'A', q2: 'Yes' });
  assert.equal(result.valid, true);
  assert.deepEqual(result.visibleFieldIds, ['q1', 'q2']);
  assert.equal(result.score, 5);
  assert.equal(result.maxScore, 5);
  assert.equal(result.passed, true);
  assert.equal(result.percentage, 100);
});

test('conditional questions do not contribute to score or required validation when hidden', () => {
  const result = evaluateFormSubmission(form, { q1: 'B' });
  assert.equal(result.valid, true);
  assert.deepEqual(result.visibleFieldIds, ['q1']);
  assert.equal(result.score, 0);
  assert.equal(result.maxScore, 2);
  assert.equal(result.passed, false);
});

test('quiz rejects missing required visible answers and unknown dropdown choices', () => {
  const missing = evaluateFormSubmission(form, {});
  assert.equal(missing.valid, false);
  assert.equal(missing.errors[0].code, 'REQUIRED_FIELD_MISSING');

  const invalid = evaluateFormSubmission(form, { q1: 'not-a-choice' });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors[0].code, 'INVALID_SELECT_OPTION');
});

test('non-quiz forms retain no public score while keeping conditional field validation', () => {
  const result = evaluateFormSubmission({ ...form, kind: 'form', completion: {} }, { q1: 'A', q2: 'Yes' });
  assert.equal(result.valid, true);
  assert.equal(result.score, null);
  assert.equal(result.passed, null);
});
