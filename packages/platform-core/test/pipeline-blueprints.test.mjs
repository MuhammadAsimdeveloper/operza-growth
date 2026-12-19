import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateStageTransition, normalizeTransitionRules } from '../src/pipeline-blueprints.mjs';

test('Pipeline Blueprint rules default safely for legacy stages', () => {
  assert.deepEqual(normalizeTransitionRules(), { requiredFields: [], checklist: [] });
  assert.deepEqual(normalizeTransitionRules(null), { requiredFields: [], checklist: [] });
});

test('Pipeline Blueprint rules retain supported fields and checklist metadata', () => {
  const rules = normalizeTransitionRules({
    requiredFields: ['contactId', 'value', 'customValues.discovery_notes'],
    checklist: [{ id: 'discovery-done', title: 'Discovery meeting completed' }]
  });
  assert.deepEqual(rules, {
    requiredFields: ['contactId', 'value', 'customValues.discovery_notes'],
    checklist: [{ id: 'discovery-done', title: 'Discovery meeting completed', required: true }]
  });
});

test('Pipeline Blueprint rules reject unsupported fields, duplicate values and unsafe shapes', () => {
  assert.throws(() => normalizeTransitionRules({ requiredFields: ['password'] }), { code: 'PIPELINE_STAGE_RULES_INVALID' });
  assert.throws(() => normalizeTransitionRules({ requiredFields: ['customValues.__proto__'] }), { code: 'PIPELINE_STAGE_RULES_INVALID' });
  assert.throws(() => normalizeTransitionRules({ requiredFields: ['name', 'name'] }), { code: 'PIPELINE_STAGE_RULES_INVALID' });
  assert.throws(() => normalizeTransitionRules({ checklist: [{ id: 'same', title: 'First' }, { id: 'same', title: 'Second' }] }), { code: 'PIPELINE_STAGE_RULES_INVALID' });
  assert.throws(() => normalizeTransitionRules({ requiredFields: Array(13).fill('name') }), { code: 'PIPELINE_STAGE_RULES_INVALID' });
  assert.throws(() => normalizeTransitionRules({ checklist: Array(21).fill({ id: 'item', title: 'Task' }) }), { code: 'PIPELINE_STAGE_RULES_INVALID' });
});

test('Pipeline Blueprint transition blocks missing required fields and required checklist items', () => {
  const result = evaluateStageTransition({
    opportunity: { name: 'Acme renewal', value: 0, customValues: { discovery_notes: 'Budget owner identified' } },
    transitionRules: {
      requiredFields: ['contactId', 'value', 'customValues.discovery_notes'],
      checklist: [
        { id: 'demo-complete', title: 'Product demo completed', required: true },
        { id: 'pricing-reviewed', title: 'Pricing reviewed', required: true },
        { id: 'optional-note', title: 'Optional internal note', required: false }
      ],
    },
    completedChecklist: ['optional-note', 'not-configured']
  });
  assert.equal(result.allowed, false);
  assert.deepEqual(result.missingFields, ['contactId']);
  assert.deepEqual(result.missingChecklist, [
    { id: 'demo-complete', title: 'Product demo completed' },
    { id: 'pricing-reviewed', title: 'Pricing reviewed' }
  ]);
  assert.deepEqual(result.completedChecklist, ['optional-note']);
});

test('Pipeline Blueprint transition accepts exact configured checklist IDs and populated proposed fields', () => {
  const result = evaluateStageTransition({
    opportunity: {
      name: 'Acme renewal',
      value: 1500,
      contactId: 'contact-1',
      customValues: { discovery_notes: 'Confirmed need' }
    },
    transitionRules: {
      requiredFields: ['name', 'value', 'contactId', 'customValues.discovery_notes'],
      checklist: [{ id: 'demo-complete', title: 'Product demo completed' }]
    },
    completedChecklist: ['demo-complete', 'unknown-id']
  });
  assert.equal(result.allowed, true);
  assert.deepEqual(result.completedChecklist, ['demo-complete']);
  assert.deepEqual(result.missingFields, []);
});

test('Pipeline Blueprint treats whitespace as empty but false and zero as populated', () => {
  const result = evaluateStageTransition({
    opportunity: { name: '  ', value: 0, source: false },
    transitionRules: { requiredFields: ['name', 'value', 'source'] }
  });
  assert.deepEqual(result.missingFields, ['name']);
});
