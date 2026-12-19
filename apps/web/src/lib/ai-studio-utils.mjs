export const AI_AGENT_TOOL_OPTIONS = Object.freeze([
  {
    id: 'crm.search_contacts',
    label: 'Search CRM contacts',
    risk: 'Read only',
    description: 'Search contacts inside the active workspace and location.'
  },
  {
    id: 'finance.issue_refund',
    label: 'Propose an invoice refund',
    risk: 'Financial — admin and human approval required',
    description: 'Creates a refund proposal; runtime authorization and separate approval evidence remain mandatory.'
  }
]);

export const DEFAULT_AGENT_TOOLS = Object.freeze(['crm.search_contacts']);
const KNOWN_TOOL_IDS = new Set(AI_AGENT_TOOL_OPTIONS.map((tool) => tool.id));

export function parseAllowedTools(value) {
  let input = value;
  if (typeof value === 'string') {
    try {
      input = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(input)) return [];
  return [...new Set(input.filter((item) => typeof item === 'string' && KNOWN_TOOL_IDS.has(item)))];
}

function boundedInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

export function buildAiAgentPayload({
  name,
  persona = 'executive',
  modelId,
  models = [],
  systemPrompt = '',
  maxSteps = 6,
  maxTokensPerRun = 4096,
  allowedTools = DEFAULT_AGENT_TOOLS
} = {}) {
  const normalizedName = String(name || '').trim();
  if (!normalizedName) throw new Error('Agent name is required.');
  if (normalizedName.length > 80) throw new Error('Agent name must be 80 characters or fewer.');

  const model = Array.isArray(models) ? models.find((entry) => entry.modelId === modelId) : null;
  if (!model || model.readiness === 'unavailable') {
    throw new Error('The selected AI model is not available. Configure its provider or select an operational model.');
  }

  const normalizedPrompt = String(systemPrompt || '').trim();
  if (normalizedPrompt.length > 20000) throw new Error('System instructions must be 20,000 characters or fewer.');

  const tools = parseAllowedTools(allowedTools);
  return {
    name: normalizedName,
    persona: String(persona || 'executive').trim() || 'executive',
    systemPrompt: normalizedPrompt,
    provider: model.provider,
    model: model.modelId,
    maxSteps: boundedInteger(maxSteps, 6, 1, 25),
    maxTokensPerRun: boundedInteger(maxTokensPerRun, 4096, 128, 8192),
    allowedTools: tools.length ? tools : [...DEFAULT_AGENT_TOOLS],
    knowledgeBaseIds: [],
    guardrails: {
      requireApprovalForExternalActions: true,
      denyUnknownTools: true,
      denyDestructiveActions: true
    },
    status: 'active'
  };
}

export function formatMicrocentsUsd(value) {
  const amount = Number(value);
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 8,
    maximumFractionDigits: 8
  }).format(safeAmount / 100000000);
}
