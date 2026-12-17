/**
 * Server-authoritative form, survey, and quiz validation/scoring.
 *
 * Conditional questions are scoreable only when their complete dependency
 * chain is visible and every submitted choice is part of the saved options.
 */

function asAnswerMap(answers) {
  return answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : null;
}

function isAnswered(value) {
  if (typeof value === 'boolean') return value === true;
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function safeResultUrl(value) {
  const raw = String(value || '').trim().slice(0, 500);
  if (!raw) return null;
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')) return raw;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function validateResultTiers(configuredTiers) {
  if (configuredTiers == null) return { tiers: [], errors: [] };
  if (!Array.isArray(configuredTiers)) {
    return {
      tiers: [],
      errors: [{ code: 'INVALID_RESULT_TIERS', message: 'Quiz result tiers must be a list.' }]
    };
  }
  if (configuredTiers.length > 20) {
    return {
      tiers: [],
      errors: [{ code: 'TOO_MANY_RESULT_TIERS', message: 'A quiz can define at most 20 result tiers.' }]
    };
  }

  const errors = [];
  const tiers = [];
  const ids = new Set();

  for (const [index, input] of configuredTiers.entries()) {
    const id = String(input?.id || '').trim().slice(0, 80);
    const name = String(input?.name || input?.label || '').trim().slice(0, 120);
    const minPercentage = Number(input?.minPercentage);
    const maxPercentage = Number(input?.maxPercentage);

    if (!id || ids.has(id)) {
      errors.push({
        code: ids.has(id) ? 'DUPLICATE_RESULT_TIER_ID' : 'INVALID_RESULT_TIER',
        field: 'completion.resultTiers.' + index + '.id',
        message: 'Each result tier must have a unique ID.'
      });
    }
    if (id) ids.add(id);
    if (!name) {
      errors.push({
        code: 'INVALID_RESULT_TIER',
        field: 'completion.resultTiers.' + index + '.name',
        message: 'Each result tier needs a name.'
      });
    }
    if (!Number.isFinite(minPercentage) || !Number.isFinite(maxPercentage) ||
        minPercentage < 0 || maxPercentage > 100 || minPercentage >= maxPercentage) {
      errors.push({
        code: 'INVALID_RESULT_TIER_RANGE',
        field: 'completion.resultTiers.' + index,
        message: 'Result tier ranges must be increasing percentages between 0 and 100.'
      });
      continue;
    }

    tiers.push({
      id,
      name,
      minPercentage,
      maxPercentage,
      message: String(input?.message || '').trim().slice(0, 1000),
      ctaLabel: String(input?.ctaLabel || '').trim().slice(0, 80) || null,
      ctaUrl: safeResultUrl(input?.ctaUrl)
    });
  }

  const ordered = [...tiers].sort((a, b) => a.minPercentage - b.minPercentage);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    const current = ordered[index];
    // Ranges are [min, max), except that a tier ending at 100 includes 100.
    if (current.minPercentage < previous.maxPercentage) {
      errors.push({
        code: 'OVERLAPPING_RESULT_TIERS',
        message: 'Quiz result tiers must not overlap.'
      });
      break;
    }
  }

  return { tiers, errors };
}

export function evaluateFormSubmission(form, answers) {
  const answerMap = asAnswerMap(answers);
  if (!answerMap) {
    return {
      valid: false,
      errors: [{ code: 'INVALID_ANSWERS', message: 'Answers must be a JSON object.' }],
      visibleFieldIds: [], score: null, maxScore: null, passed: null,
      percentage: null, categoryScores: [], resultTier: null
    };
  }
  if (JSON.stringify(answerMap).length > 65_536) {
    return {
      valid: false,
      errors: [{ code: 'ANSWERS_TOO_LARGE', message: 'Submission payload exceeds maximum allowed size.' }],
      visibleFieldIds: [], score: null, maxScore: null, passed: null,
      percentage: null, categoryScores: [], resultTier: null
    };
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
      percentage: null,
      categoryScores: [],
      resultTier: null
    };
  }

  const categoryInputs = form?.scoringCategories;
  const categoryList = Array.isArray(categoryInputs) ? categoryInputs : [];
  if (categoryInputs != null && !Array.isArray(categoryInputs)) {
    errors.push({ code: 'INVALID_SCORING_CATEGORIES', message: 'Quiz scoring categories must be a list.' });
  }
  const categoryById = new Map();
  for (const [index, category] of categoryList.entries()) {
    const id = String(category?.id || '').trim();
    const name = String(category?.name || category?.label || '').trim().slice(0, 120);
    if (!id || categoryById.has(id)) {
      errors.push({
        code: categoryById.has(id) ? 'DUPLICATE_SCORE_CATEGORY' : 'INVALID_SCORE_CATEGORY',
        field: 'scoringCategories.' + index,
        message: 'Each scoring category must have a unique ID.'
      });
      continue;
    }
    categoryById.set(id, { id, name: name || id });
  }

  const tierValidation = validateResultTiers(form?.completion?.resultTiers);
  errors.push(...tierValidation.errors);

  let score = 0;
  let maxScore = 0;
  const categoryTotals = new Map(
    [...categoryById.values()].map((category) => [category.id, { ...category, score: 0, maxScore: 0 }])
  );

  for (const field of visibleFields) {
    if (!field.points || typeof field.points !== 'object' || Array.isArray(field.points)) continue;
    const categoryId = field.scoreCategoryId == null || field.scoreCategoryId === ''
      ? null
      : String(field.scoreCategoryId);
    if (categoryId && !categoryById.has(categoryId)) {
      errors.push({
        code: 'UNKNOWN_SCORE_CATEGORY',
        fieldId: field.id,
        message: 'The scoring category for this question is not configured.'
      });
    }

    const choices = Array.isArray(field.options) ? field.options.map(String) : [];
    const pointValues = choices
      .map((choice) => Number(field.points[choice]))
      .filter((value) => Number.isFinite(value) && value >= 0);
    const fieldMax = pointValues.length ? Math.max(0, ...pointValues) : 0;
    maxScore += fieldMax;
    if (categoryId && categoryTotals.has(categoryId)) {
      categoryTotals.get(categoryId).maxScore += fieldMax;
    }

    const selected = String(answerMap[field.id] ?? '');
    if (choices.includes(selected)) {
      const points = Number(field.points[selected]);
      if (Number.isFinite(points) && points >= 0) {
        score += points;
        if (categoryId && categoryTotals.has(categoryId)) {
          categoryTotals.get(categoryId).score += points;
        }
      }
    }
  }

  const configuredPassing = form?.completion?.passingScore;
  const hasPassingScore = configuredPassing !== undefined && configuredPassing !== null && configuredPassing !== '';
  const passingScore = hasPassingScore ? Number(configuredPassing) : null;
  const validPassingScore = passingScore === null || (Number.isFinite(passingScore) && passingScore >= 0);
  if (!validPassingScore) {
    errors.push({ code: 'INVALID_PASSING_SCORE', message: 'The quiz has an invalid passing-score configuration.' });
  }

  const percentage = maxScore > 0 ? Math.round((score / maxScore) * 10_000) / 100 : 0;
  const categoryScores = [...categoryTotals.values()].map((category) => ({
    categoryId: category.id,
    name: category.name,
    score: category.score,
    maxScore: category.maxScore,
    percentage: category.maxScore > 0
      ? Math.round((category.score / category.maxScore) * 10_000) / 100
      : 0
  }));

  const resultTier = tierValidation.errors.length === 0
    ? tierValidation.tiers.find((tier) =>
        percentage >= tier.minPercentage &&
        (percentage < tier.maxPercentage || (percentage === 100 && tier.maxPercentage === 100))
      ) || null
    : null;

  return {
    valid: errors.length === 0,
    errors,
    visibleFieldIds: visibleFields.map((field) => field.id),
    score,
    maxScore,
    passed: passingScore === null ? null : score >= passingScore,
    percentage,
    passingScore: validPassingScore ? passingScore : null,
    categoryScores,
    resultTier
  };
}
