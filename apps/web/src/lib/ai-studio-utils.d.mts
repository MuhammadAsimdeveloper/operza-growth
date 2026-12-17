export interface AiAgentModel {
  provider: string;
  modelId: string;
  readiness: string;
}
export interface AiAgentToolOption {
  id: string;
  label: string;
  risk: string;
  description: string;
}
export const AI_AGENT_TOOL_OPTIONS: readonly AiAgentToolOption[];
export const DEFAULT_AGENT_TOOLS: readonly string[];
export function parseAllowedTools(value: unknown): string[];
export function buildAiAgentPayload(input: {
  name?: string;
  persona?: string;
  modelId?: string;
  models?: AiAgentModel[];
  systemPrompt?: string;
  maxSteps?: number;
  maxTokensPerRun?: number;
  allowedTools?: unknown;
}): {
  name: string;
  persona: string;
  systemPrompt: string;
  provider: string;
  model: string;
  maxSteps: number;
  maxTokensPerRun: number;
  allowedTools: string[];
  knowledgeBaseIds: string[];
  guardrails: {
    requireApprovalForExternalActions: boolean;
    denyUnknownTools: boolean;
    denyDestructiveActions: boolean;
  };
  status: string;
};
export function formatMicrocentsUsd(value: number | string | null | undefined): string;
