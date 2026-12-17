import { validatePageSchema } from '../sites-2-0.mjs';
import { validateWorkflowGraphV2 } from '../../../workflow-engine/src/graph-validator-v2.mjs';

const MAX_DRAFT_BYTES = 262_144;
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const SECRET_KEY_RE = /(password|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key|client[_-]?secret)/i;

function inspectSafeJson(value, path = 'draft', depth = 0) {
  if (depth > 12) {
    throw Object.assign(new Error(path + ' exceeds the supported nesting depth.'), { code: 'AI_DRAFT_TOO_DEEP' });
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => inspectSafeJson(item, path + '[' + index + ']', depth + 1));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw Object.assign(new Error(path + ' contains an unsafe object property.'), { code: 'AI_DRAFT_UNSAFE_PROPERTY' });
    }
    if (SECRET_KEY_RE.test(key)) {
      throw Object.assign(new Error(path + '.' + key + ' contains credential-like material.'), { code: 'AI_DRAFT_SECRET_FIELD' });
    }
    inspectSafeJson(child, path + '.' + key, depth + 1);
  }
}

export function parseStructuredDraft(content) {
  let parsed = content;
  if (typeof content === 'string') {
    const raw = content.trim();
    if (!raw || Buffer.byteLength(raw, 'utf8') > MAX_DRAFT_BYTES) {
      throw Object.assign(new Error('AI response is empty or exceeds the draft size limit.'), { code: 'AI_DRAFT_TOO_LARGE' });
    }
    const unfenced = raw.replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '').trim();
    try {
      parsed = JSON.parse(unfenced);
    } catch {
      throw Object.assign(new Error('AI provider did not return valid JSON.'), { code: 'AI_DRAFT_INVALID_JSON' });
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('AI draft must be a JSON object.'), { code: 'AI_DRAFT_INVALID_SHAPE' });
  }
  if (Buffer.byteLength(JSON.stringify(parsed), 'utf8') > MAX_DRAFT_BYTES) {
    throw Object.assign(new Error('AI draft exceeds the maximum payload size.'), { code: 'AI_DRAFT_TOO_LARGE' });
  }
  inspectSafeJson(parsed);
  return parsed;
}

export function validateAiSitePageDraft(draft) {
  const page = {
    slug: String(draft?.slug || '/').trim(),
    title: String(draft?.title || '').trim(),
    sections: Array.isArray(draft?.sections) ? draft.sections : [],
    seoMeta: draft?.seoMeta && typeof draft.seoMeta === 'object' ? draft.seoMeta : {}
  };
  const validation = validatePageSchema(page);
  return {
    valid: validation.valid,
    errors: validation.valid ? [] : [{
      code: validation.code || 'INVALID_SITE_DRAFT',
      message: validation.error || 'Generated page failed schema validation.'
    }],
    draft: validation.valid ? page : null,
    schemaVersion: validation.schemaVersion || null
  };
}

export function validateAiWorkflowDraft(draft) {
  const graph = {
    nodes: Array.isArray(draft?.nodes) ? draft.nodes : [],
    edges: Array.isArray(draft?.edges) ? draft.edges : [],
    trigger: draft?.trigger && typeof draft.trigger === 'object' ? draft.trigger : null,
    governancePolicy: draft?.governancePolicy && typeof draft.governancePolicy === 'object'
      ? draft.governancePolicy
      : {}
  };
  const validation = validateWorkflowGraphV2(graph);
  return {
    valid: validation.valid,
    errors: validation.errors,
    warnings: validation.warnings,
    draft: validation.valid ? graph : null
  };
}
