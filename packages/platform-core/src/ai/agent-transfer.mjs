/**
 * Portable Operza AI agent configuration bundles.
 *
 * Bundles intentionally exclude tenant IDs, record IDs, credentials, memories,
 * and knowledge-source identifiers. Imports are always created as drafts.
 */

export const AGENT_BUNDLE_FORMAT = 'operza.ai-agent';
export const AGENT_BUNDLE_VERSION = 1;
const AVAILABLE_READINESS = new Set([
  'configured',
  'connection_tested',
  'capability_verified',
  'operationally_verified',
  'sandbox_verified',
  'credential_verified',
  'production_connected'
]);

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }
  return value;
}

function listOfStrings(value, maxItems = 50) {
  const parsed = parseJson(value, []);
  if (!Array.isArray(parsed)) return [];
  return [...new Set(parsed
    .filter((item) => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean))].slice(0, maxItems);
}

function portableGuardrails(value) {
  const source = parseJson(value, {});
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const allowed = [
    'requireApprovalForExternalActions',
    'requireHumanReview',
    'allowExternalTools',
    'allowMemory',
    'allowWebSearch'
  ];
  return Object.fromEntries(allowed
    .filter((key) => typeof source[key] === 'boolean')
    .map((key) => [key, source[key]]));
}

export function exportAgentBundle(agent = {}) {
  const allowedTools = listOfStrings(agent.allowed_tools ?? agent.allowedTools);
  return {
    format: AGENT_BUNDLE_FORMAT,
    formatVersion: AGENT_BUNDLE_VERSION,
    agent: {
      name: String(agent.name || '').trim().slice(0, 80),
      persona: String(agent.persona || 'executive').trim().slice(0, 60),
      systemPrompt: String(agent.system_prompt ?? agent.systemPrompt ?? '').slice(0, 20_000),
      provider: String(agent.provider || '').trim().slice(0, 80),
      model: String(agent.model || '').trim().slice(0, 180),
      maxSteps: Math.min(25, Math.max(1, Number(agent.max_steps ?? agent.maxSteps) || 6)),
      maxTokensPerRun: Math.min(8192, Math.max(128, Number(agent.max_tokens_per_run ?? agent.maxTokensPerRun) || 4096)),
      allowedTools,
      // KB source IDs are tenant-owned. The destination admin must attach
      // destination workspace sources after import.
      knowledgeBaseIds: [],
      guardrails: portableGuardrails(agent.guardrails)
    }
  };
}

export function validateAgentImport(bundle, { models = [], toolIds = [] } = {}) {
  const errors = [];
  const source = bundle && typeof bundle === 'object' && !Array.isArray(bundle) ? bundle : null;

  if (!source || source.format !== AGENT_BUNDLE_FORMAT || source.formatVersion !== AGENT_BUNDLE_VERSION) {
    errors.push({
      code: 'UNSUPPORTED_AGENT_BUNDLE',
      message: 'The agent bundle format or version is not supported.'
    });
  }
  if (!source || JSON.stringify(source).length > 131_072) {
    errors.push({
      code: 'INVALID_AGENT_BUNDLE_SIZE',
      message: 'The agent bundle is invalid or exceeds the 128 KB import limit.'
    });
  }

  const agent = source?.agent && typeof source.agent === 'object' && !Array.isArray(source.agent)
    ? source.agent
    : {};
  const name = String(agent.name || '').trim();
  const persona = String(agent.persona || 'executive').trim();
  const systemPrompt = String(agent.systemPrompt || '');
  const provider = String(agent.provider || '').trim();
  const model = String(agent.model || '').trim();
  const maxSteps = Number(agent.maxSteps);
  const maxTokensPerRun = Number(agent.maxTokensPerRun);
  const allowedTools = Array.isArray(agent.allowedTools)
    ? [...new Set(agent.allowedTools.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean))]
    : [];
  const knownTools = new Set(Array.isArray(toolIds) ? toolIds : []);

  if (!name || name.length > 80) {
    errors.push({ code: 'INVALID_AGENT_NAME', message: 'Agent name must contain 1–80 characters.' });
  }
  if (!persona || persona.length > 60) {
    errors.push({ code: 'INVALID_AGENT_PERSONA', message: 'Agent persona must contain 1–60 characters.' });
  }
  if (systemPrompt.length > 20_000) {
    errors.push({ code: 'INVALID_AGENT_PROMPT', message: 'Agent instructions may not exceed 20,000 characters.' });
  }
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 25 ||
      !Number.isInteger(maxTokensPerRun) || maxTokensPerRun < 128 || maxTokensPerRun > 8192) {
    errors.push({
      code: 'INVALID_AGENT_LIMITS',
      message: 'Agent limits must be 1–25 steps and 128–8,192 tokens per run.'
    });
  }

  const selectedModel = (Array.isArray(models) ? models : []).find((item) =>
    item?.modelId === model && item?.provider === provider
  );
  if (!selectedModel) {
    const matchingModel = (Array.isArray(models) ? models : []).find((item) => item?.modelId === model);
    errors.push({
      code: matchingModel ? 'AI_MODEL_PROVIDER_MISMATCH' : 'AI_MODEL_UNAVAILABLE',
      message: matchingModel
        ? 'The selected provider does not match the model registry.'
        : 'The selected provider and model are not available in this workspace.'
    });
  } else if (!AVAILABLE_READINESS.has(String(selectedModel.readiness || '').toLowerCase())) {
    errors.push({
      code: 'AI_MODEL_UNAVAILABLE',
      message: 'The selected model is not configured for execution in this workspace.'
    });
  }

  if (allowedTools.length > 30 || allowedTools.some((toolId) => !knownTools.has(toolId))) {
    errors.push({
      code: 'AI_AGENT_TOOL_UNAVAILABLE',
      message: 'The agent bundle contains tools that are not registered on this server.'
    });
  }

  const guardrails = portableGuardrails(agent.guardrails);
  if (!Object.hasOwn(guardrails, 'requireApprovalForExternalActions')) {
    guardrails.requireApprovalForExternalActions = true;
  }

  return {
    valid: errors.length === 0,
    errors,
    value: errors.length === 0 ? {
      name,
      persona,
      systemPrompt,
      provider,
      model,
      maxSteps,
      maxTokensPerRun,
      allowedTools,
      // Imports never inherit IDs from a source workspace.
      knowledgeBaseIds: [],
      guardrails,
      status: 'draft'
    } : null
  };
}
