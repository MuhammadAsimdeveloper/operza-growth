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

test('quiz scoring returns category totals and the matching configured result tier', () => {
  const categorized = {
    ...form,
    scoringCategories: [
      { id: 'fundamentals', name: 'Fundamentals' },
      { id: 'practical', name: 'Practical skills' }
    ],
    fields: [
      { id: 'q1', label: 'First question', type: 'select', required: true, options: ['A', 'B'], points: { A: 2, B: 0 }, scoreCategoryId: 'fundamentals' },
      { id: 'q2', label: 'Second question', type: 'select', required: true, options: ['A', 'B'], points: { A: 1, B: 0 }, scoreCategoryId: 'fundamentals' },
      { id: 'q3', label: 'Third question', type: 'select', required: true, options: ['A', 'B'], points: { A: 2, B: 0 }, scoreCategoryId: 'practical' }
    ],
    completion: {
      showScore: true,
      resultTiers: [
        { id: 'beginner', name: 'Beginner', minPercentage: 0, maxPercentage: 50, message: 'Keep practising.' },
        { id: 'ready', name: 'Ready', minPercentage: 50, maxPercentage: 100, message: 'Good work.', ctaLabel: 'View next lesson', ctaUrl: '/lessons/next' }
      ]
    }
  };

  const result = evaluateFormSubmission(categorized, { q1: 'A', q2: 'B', q3: 'A' });
  assert.equal(result.valid, true);
  assert.deepEqual(result.categoryScores, [
    { categoryId: 'fundamentals', name: 'Fundamentals', score: 2, maxScore: 3, percentage: 66.67 },
    { categoryId: 'practical', name: 'Practical skills', score: 2, maxScore: 2, percentage: 100 }
  ]);
  assert.deepEqual(result.resultTier, {
    id: 'ready',
    name: 'Ready',
    minPercentage: 50,
    maxPercentage: 100,
    message: 'Good work.',
    ctaLabel: 'View next lesson',
    ctaUrl: '/lessons/next'
  });
});

test('quiz result tier lower bound is inclusive and upper bound is exclusive', () => {
  const tiered = {
    kind: 'quiz',
    fields: [
      { id: 'q1', type: 'select', options: ['yes', 'no'], points: { yes: 1, no: 0 } },
      { id: 'q2', type: 'select', options: ['yes', 'no'], points: { yes: 1, no: 0 } }
    ],
    completion: {
      resultTiers: [
        { id: 'low', name: 'Low', minPercentage: 0, maxPercentage: 50 },
        { id: 'high', name: 'High', minPercentage: 50, maxPercentage: 100 }
      ]
    }
  };
  assert.equal(evaluateFormSubmission(tiered, { q1: 'no', q2: 'no' }).resultTier.id, 'low');
  assert.equal(evaluateFormSubmission(tiered, { q1: 'yes', q2: 'no' }).percentage, 50);
  assert.equal(evaluateFormSubmission(tiered, { q1: 'yes', q2: 'no' }).resultTier.id, 'high');
});
test('quiz rejects overlapping result tiers and unknown scoring categories', () => {
  const invalid = {
    kind: 'quiz',
    scoringCategories: [{ id: 'known', name: 'Known' }],
    fields: [{ id: 'q', type: 'select', options: ['a'], points: { a: 1 }, scoreCategoryId: 'missing' }],
    completion: {
      resultTiers: [
        { id: 'one', name: 'One', minPercentage: 0, maxPercentage: 60 },
        { id: 'two', name: 'Two', minPercentage: 50, maxPercentage: 100 }
      ]
    }
  };
  const result = evaluateFormSubmission(invalid, { q: 'a' });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.code === 'OVERLAPPING_RESULT_TIERS'));
  assert.ok(result.errors.some((error) => error.code === 'UNKNOWN_SCORE_CATEGORY'));
});

test('quiz category results ignore conditional fields that are not visible', () => {
  const conditional = {
    kind: 'quiz',
    scoringCategories: [{ id: 'core', name: 'Core' }],
    fields: [
      { id: 'gate', type: 'select', options: ['no', 'yes'], points: { yes: 1, no: 0 }, scoreCategoryId: 'core' },
      { id: 'followup', type: 'select', options: ['yes', 'no'], points: { yes: 5, no: 0 }, scoreCategoryId: 'core', showIf: { fieldId: 'gate', equals: 'yes' } }
    ],
    completion: { resultTiers: [{ id: 'low', name: 'Low', minPercentage: 0, maxPercentage: 100 }] }
  };
  const result = evaluateFormSubmission(conditional, { gate: 'no' });
  assert.equal(result.valid, true);
  assert.deepEqual(result.categoryScores, [
    { categoryId: 'core', name: 'Core', score: 0, maxScore: 1, percentage: 0 }
  ]);
  assert.equal(result.resultTier.id, 'low');
});
