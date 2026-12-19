const CORE_FIELDS = new Set(['name', 'value', 'contactId', 'closeDate', 'source']);
const CUSTOM_FIELD_PATH = /^customValues\.([a-z][a-z0-9_]{0,63})$/;
const CHECKLIST_ID = /^[a-z][a-z0-9_-]{0,63}$/;
export const MAX_BLUEPRINT_REQUIRED_FIELDS = 12;
export const MAX_BLUEPRINT_CHECKLIST_ITEMS = 20;

function invalid(message) {
  return Object.assign(new TypeError(message), { code: 'PIPELINE_STAGE_RULES_INVALID' });
}

function hasOwn(object, key) {
  return Boolean(object && typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, key));
}

function isPresent(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

/**
 * Validates and canonicalises the transition rules stored on one pipeline stage.
 * Only a small allow-list of top-level opportunity fields is addressable. Custom
 * values must use a safe, explicit customValues.<key> path.
 */
export function normalizeTransitionRules(input = {}) {
  if (input == null) input = {};
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Pipeline transitionRules must be an object');
  }

  const rawFields = input.requiredFields ?? [];
  const rawChecklist = input.checklist ?? [];
  if (!Array.isArray(rawFields) || rawFields.length > MAX_BLUEPRINT_REQUIRED_FIELDS) {
    throw invalid(`requiredFields must be an array with at most ${MAX_BLUEPRINT_REQUIRED_FIELDS} entries`);
  }
  if (!Array.isArray(rawChecklist) || rawChecklist.length > MAX_BLUEPRINT_CHECKLIST_ITEMS) {
    throw invalid(`checklist must be an array with at most ${MAX_BLUEPRINT_CHECKLIST_ITEMS} entries`);
  }

  const seenFields = new Set();
  const requiredFields = rawFields.map((raw) => {
    if (typeof raw !== 'string') throw invalid('Every required field must be a string');
    const field = raw.trim();
    if (!CORE_FIELDS.has(field) && !CUSTOM_FIELD_PATH.test(field)) {
      throw invalid(`Unsupported required field: ${field || '(empty)'}`);
    }
    if (seenFields.has(field)) throw invalid(`Duplicate required field: ${field}`);
    seenFields.add(field);
    return field;
  });

  const seenChecklist = new Set();
  const checklist = rawChecklist.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw invalid('Every checklist item must be an object');
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!CHECKLIST_ID.test(id)) throw invalid('Checklist item ID must be a lower-case identifier');
    if (seenChecklist.has(id)) throw invalid(`Duplicate checklist item ID: ${id}`);
    if (!title || title.length > 120) throw invalid('Checklist item title must be between 1 and 120 characters');
    if (raw.required !== undefined && typeof raw.required !== 'boolean') {
      throw invalid(`Checklist item ${id} required must be a boolean`);
    }
    seenChecklist.add(id);
    return { id, title, required: raw.required !== false };
  });

  return { requiredFields, checklist };
}

function readOpportunityField(opportunity, field) {
  if (field.startsWith('customValues.')) {
    const key = field.slice('customValues.'.length);
    return hasOwn(opportunity?.customValues, key) ? opportunity.customValues[key] : undefined;
  }
  return hasOwn(opportunity, field) ? opportunity[field] : undefined;
}

/**
 * Evaluates a proposed transition without mutating the opportunity or rules.
 * Unknown checklist IDs never satisfy a configured checklist item.
 */
export function evaluateStageTransition({
  opportunity = {},
  transitionRules = {},
  completedChecklist = []
} = {}) {
  const rules = normalizeTransitionRules(transitionRules);
  const completedInput = Array.isArray(completedChecklist) ? completedChecklist : [];
  const requestedIds = new Set(completedInput.filter((id) => typeof id === 'string'));
  const completedIds = rules.checklist
    .filter((item) => requestedIds.has(item.id))
    .map((item) => item.id);
  const completedSet = new Set(completedIds);

  const missingFields = rules.requiredFields.filter((field) => !isPresent(readOpportunityField(opportunity, field)));
  const missingChecklist = rules.checklist.filter((item) => item.required && !completedSet.has(item.id));

  return {
    allowed: missingFields.length === 0 && missingChecklist.length === 0,
    missingFields,
    missingChecklist: missingChecklist.map(({ id, title }) => ({ id, title })),
    completedChecklist: completedIds,
    rules
  };
}
