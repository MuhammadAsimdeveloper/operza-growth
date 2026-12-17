/**
 * Server-authoritative form, survey, and quiz validation/scoring.
 *
 * A conditional question is scoreable only when its complete dependency chain
 * is visible and the submitted choice is part of the persisted field options.
 */
function asAnswerMap(answers) {
  return answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : null;
}

function isAnswered(value) {
  if (typeof value === 'boolean') return value === true;
  return value !== undefined && value !== null && String(value).trim() !== '';
}

export function evaluateFormSubmission(form, answers) {
  const answerMap = asAnswerMap(answers);
  if (!answerMap) {
    return { valid: false, errors: [{ code: 'INVALID_ANSWERS', message: 'Answers must be a JSON object.' }], visibleFieldIds: [], score: null, maxScore: null, passed: null, percentage: null };
  }
  if (JSON.stringify(answerMap).length > 65_536) {
    return { valid: false, errors: [{ code: 'ANSWERS_TOO_LARGE', message: 'Submission payload exceeds maximum allowed size.' }], visibleFieldIds: [], score: null, maxScore: null, passed: null, percentage: null };
  }

  const fields = Array.isArray(form?.fields) ? form.fields : [];
  const fieldsById = new Map(fields.filter((field) => field?.id).map((field) => [field.id, field]));
  const visibilityCache = new Map();

  function isVisible(fieldId, visiting = new Set()) {
    if (visibilityCache.has(fieldId)) return visibilityCache.get(fieldId);
    const field = fieldsById.get(fieldId);
    if (!field) return false;
    if (!field.showIf?.fieldId) {
      visibilityCache.set(fieldId, true);
      return true;
    }
    if (visiting.has(fieldId)) {
      visibilityCache.set(fieldId, false);
      return false;
    }
    const next = new Set(visiting);
    next.add(fieldId);
    const parent = fieldsById.get(field.showIf.fieldId);
    const visible = Boolean(
      parent &&
      parent.type === 'select' &&
      isVisible(parent.id, next) &&
      String(answerMap[parent.id] ?? '') === String(field.showIf.equals ?? '')
    );
    visibilityCache.set(fieldId, visible);
    return visible;
  }

  const visibleFields = fields.filter((field) => isVisible(field.id));
  const errors = [];
  for (const field of visibleFields) {
    const answer = answerMap[field.id];
    if (field.required && !isAnswered(answer)) {
      errors.push({
        code: 'REQUIRED_FIELD_MISSING',
        fieldId: field.id,
        message: 'Please answer: ' + String(field.label || 'Required question').slice(0, 120)
      });
      continue;
    }
    if (field.type === 'select' && isAnswered(answer)) {
      const choices = Array.isArray(field.options) ? field.options.map(String) : [];
      if (!choices.includes(String(answer))) {
        errors.push({
          code: 'INVALID_SELECT_OPTION',
          fieldId: field.id,
          message: 'Select a valid option for: ' + String(field.label || 'Question').slice(0, 120)
        });
      }
    }
  }

  const scoringEnabled = form?.kind === 'quiz' || form?.kind === 'survey';
  if (!scoringEnabled) {
    return {
      valid: errors.length === 0,
      errors,
      visibleFieldIds: visibleFields.map((field) => field.id),
      score: null,
      maxScore: null,
      passed: null,
      percentage: null
    };
  }

  let score = 0;
  let maxScore = 0;
  for (const field of visibleFields) {
    if (field.type !== 'select' || !field.points || typeof field.points !== 'object') continue;
    const choices = Array.isArray(field.options) ? field.options.map(String) : [];
    const pointValues = choices.map((choice) => Number(field.points[choice])).filter((value) => Number.isFinite(value) && value >= 0);
    maxScore += pointValues.length ? Math.max(0, ...pointValues) : 0;
    const selected = String(answerMap[field.id] ?? '');
    if (choices.includes(selected)) {
      const points = Number(field.points[selected]);
      if (Number.isFinite(points) && points >= 0) score += points;
    }
  }

  const configuredPassing = form?.completion?.passingScore;
  const hasPassingScore = configuredPassing !== undefined && configuredPassing !== null && configuredPassing !== '';
  const passingScore = hasPassingScore ? Number(configuredPassing) : null;
  const validPassingScore = passingScore === null || (Number.isFinite(passingScore) && passingScore >= 0);
  if (!validPassingScore) {
    errors.push({ code: 'INVALID_PASSING_SCORE', message: 'The quiz has an invalid passing-score configuration.' });
  }

  return {
    valid: errors.length === 0,
    errors,
    visibleFieldIds: visibleFields.map((field) => field.id),
    score,
    maxScore,
    passed: passingScore === null ? null : score >= passingScore,
    percentage: maxScore > 0 ? Math.round((score / maxScore) * 10_000) / 100 : 0,
    passingScore: validPassingScore ? passingScore : null
  };
}
