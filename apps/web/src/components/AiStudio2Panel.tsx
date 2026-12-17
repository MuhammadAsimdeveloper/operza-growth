import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '../lib/api';
import { Badge, EmptyState } from './ui';
import { Icon } from './Icon';
import {
  AI_AGENT_TOOL_OPTIONS,
  DEFAULT_AGENT_TOOLS,
  buildAiAgentPayload,
  formatMicrocentsUsd,
  parseAllowedTools
} from '../lib/ai-studio-utils.mjs';

interface ModelEntry {
  provider: string;
  modelId: string;
  contextWindow: number;
  readiness: string;
  toolCalling: boolean;
  paid: boolean;
}
interface SpecialistEntry {
  type: string;
  purpose: string;
  allowedTools: string[];
  approvalPolicy: string;
}
interface AgentRow {
  id: string;
  name: string;
  persona: string;
  provider: string;
  model: string;
  status: string;
  max_steps: number;
  max_tokens_per_run?: number;
  allowed_tools?: string[] | string;
  version?: number;
  created_at?: string;
}
interface RunRow {
  id: string;
  model: string;
  status: string;
  steps_count: number;
  estimated_cost_microcents: number;
  duration_ms?: number;
  error_code?: string;
  created_at: string;
}
interface AgencyAiGovernance {
  month: string;
  monthlyBudgetMicrocents: number;
  spentMicrocents: number;
  remainingMicrocents: number;
  usagePercent: number;
  alertThresholdPercent: number;
  hardLimit: boolean;
  inputTokens: number;
  outputTokens: number;
  embeddingTokens: number;
  voiceSeconds: number;
  events: number;
  updatedBy?: string | null;
  updatedAt?: string | null;
}
interface MemoryRow {
  id: string;
  scope: 'user' | 'agency';
  memory_key: string;
  content: string;
  expires_at?: string | null;
  created_at: string;
}
interface PersistenceState {
  mode: 'postgres' | 'json';
  available: boolean;
  required?: string;
}
interface AgentDraft {
  name: string;
  persona: string;
  modelId: string;
  systemPrompt: string;
  maxSteps: number;
  maxTokensPerRun: number;
  allowedTools: string[];
}
type StudioTab = 'agents' | 'models' | 'runs' | 'voice' | 'memory' | 'evals';

const TABS: Array<{ id: StudioTab; label: string }> = [
  { id: 'agents', label: 'Agents & Templates' },
  { id: 'voice', label: 'Voice Agents' },
  { id: 'models', label: 'Model Gateway' },
  { id: 'runs', label: 'Run History' },
  { id: 'memory', label: 'Memory' },
  { id: 'evals', label: 'Safety & Evals' }
];

const INITIAL_DRAFT: AgentDraft = {
  name: '',
  persona: 'executive',
  modelId: 'operza-deterministic-v1',
  systemPrompt: 'You are an Operza workspace agent. Follow workspace policies, use only assigned tools, and never claim an action succeeded unless the platform confirms it.',
  maxSteps: 6,
  maxTokensPerRun: 4096,
  allowedTools: [...DEFAULT_AGENT_TOOLS]
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The request could not be completed.';
}

function dateLabel(value?: string): string {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleString();
}

export function AiStudio2Panel() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<StudioTab>('agents');
  const [createOpen, setCreateOpen] = useState(false);
  const [savingAgent, setSavingAgent] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState<AgentDraft>(INITIAL_DRAFT);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [agentPrompt, setAgentPrompt] = useState('');
  const [runningAgent, setRunningAgent] = useState(false);
  const [agentRunError, setAgentRunError] = useState<string | null>(null);
  const [agentRunResult, setAgentRunResult] = useState<any>(null);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [versionAgentId, setVersionAgentId] = useState('');
  const [selectedRunId, setSelectedRunId] = useState('');
  const [pendingApprovalIds, setPendingApprovalIds] = useState<string[]>([]);
  const [voiceName, setVoiceName] = useState('Website Voice Assistant');
  const [voiceDescription, setVoiceDescription] = useState('Answers website visitor questions and hands off complex requests.');
  const [voicePrompt, setVoicePrompt] = useState('You are a helpful voice assistant. Be concise, answer only from approved workspace information, and transfer complex requests to a human.');
  const [voiceModelKey, setVoiceModelKey] = useState('');
  const [voiceChannel, setVoiceChannel] = useState<'web' | 'phone' | 'sip' | 'whatsapp'>('web');
  const [voiceLanguage, setVoiceLanguage] = useState('en');
  const [voiceTestPrompt, setVoiceTestPrompt] = useState('A visitor asks about pricing and wants to speak to a person.');
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [voiceTestResult, setVoiceTestResult] = useState<any>(null);

  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryKey, setMemoryKey] = useState('');
  const [memoryContent, setMemoryContent] = useState('');
  const [memoryScope, setMemoryScope] = useState<'user' | 'agency'>('user');
  const [memoryConsent, setMemoryConsent] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  const [evalRunning, setEvalRunning] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evalSummary, setEvalSummary] = useState<{ passed: boolean; passedCases: number; totalCases: number } | null>(null);
  const [budgetDraft, setBudgetDraft] = useState('50');
  const [budgetAlertDraft, setBudgetAlertDraft] = useState('80');
  const [budgetHardLimitDraft, setBudgetHardLimitDraft] = useState(true);
  const [savingBudget, setSavingBudget] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [budgetNotice, setBudgetNotice] = useState<string | null>(null);

  const modelsQuery = useQuery<{ models?: ModelEntry[] }>({
    queryKey: ['ai', 'v2', 'models'],
    queryFn: () => request('/api/ai/v2/models')
  });
  const specialistsQuery = useQuery<{ specialists?: SpecialistEntry[] }>({
    queryKey: ['ai', 'v2', 'specialists'],
    queryFn: () => request('/api/ai/v2/specialists')
  });
  const agentsQuery = useQuery<{ agents?: AgentRow[]; persistence?: PersistenceState }>({
    queryKey: ['ai', 'v2', 'agents'],
    queryFn: () => request('/api/ai/v2/agents')
  });
  const runsQuery = useQuery<{ runs?: RunRow[]; persistence?: PersistenceState }>({
    queryKey: ['ai', 'v2', 'runs'],
    queryFn: () => request('/api/ai/v2/runs')
  });
  const versionsQuery = useQuery<{ versions?: Array<{ id: string; version: number; configuration: Record<string, unknown>; created_at: string }> }>({
    queryKey: ['ai', 'v2', 'agents', versionAgentId, 'versions'],
    queryFn: () => request('/api/ai/v2/agents/' + encodeURIComponent(versionAgentId) + '/versions'),
    enabled: Boolean(versionAgentId)
  });
  const runDetailQuery = useQuery<any>({
    queryKey: ['ai', 'v2', 'runs', selectedRunId],
    queryFn: () => request('/api/ai/v2/runs/' + encodeURIComponent(selectedRunId)),
    enabled: Boolean(selectedRunId)
  });
  const governanceQuery = useQuery<{ governance?: AgencyAiGovernance; persistence?: PersistenceState }>({
    queryKey: ['ai', 'v2', 'usage'],
    queryFn: () => request('/api/ai/v2/usage')
  });
  const memoriesQuery = useQuery<{ memories?: MemoryRow[]; persistence?: PersistenceState }>({
    queryKey: ['ai', 'v2', 'memories'],
    queryFn: () => request('/api/ai/v2/memories')
  });
  const voiceAgentsQuery = useQuery<{
    voiceAgents?: any[];
    textModels?: Array<{ id: string; provider: string; available: boolean; providerStatus: string; capabilities?: Record<string, boolean> }>;
    audioModels?: Array<{ id: string; provider: string; available: boolean; providerStatus: string; capabilities?: Record<string, boolean> }>;
    channels?: Record<string, boolean>;
  }>({
    queryKey: ['ai', 'v2', 'voice-agents'],
    queryFn: () => request('/api/ai/v2/voice-agents'),
    enabled: tab === 'voice'
  });

  const models = modelsQuery.data?.models ?? [];
  const agents = agentsQuery.data?.agents ?? [];
  const runs = runsQuery.data?.runs ?? [];
  const memories = memoriesQuery.data?.memories ?? [];
  const voiceAgents = voiceAgentsQuery.data?.voiceAgents ?? [];
  const voiceTextModels = voiceAgentsQuery.data?.textModels ?? [];
  const availableVoiceModels = voiceTextModels.filter((model) => model.available && model.capabilities?.textGeneration);
  const selectedVoiceModel = availableVoiceModels.find((model) => model.provider + '|' + model.id === voiceModelKey) || availableVoiceModels[0] || null;
  const governance = governanceQuery.data?.governance || null;
  const persistence = agentsQuery.data?.persistence ?? runsQuery.data?.persistence ?? memoriesQuery.data?.persistence ?? governanceQuery.data?.persistence;

  useEffect(() => {
    if (!governance) return;
    setBudgetDraft((governance.monthlyBudgetMicrocents / 1_000_000).toFixed(2));
    setBudgetAlertDraft(String(governance.alertThresholdPercent));
    setBudgetHardLimitDraft(governance.hardLimit);
  }, [governance]);
  const storageUnavailable = persistence?.available === false;
  const selectedModel = models.find((model) => model.modelId === draft.modelId);
  const selectedAgent = agents.find((agent) => agent.id === selectedAgentId) || null;

  const updateDraft = (patch: Partial<AgentDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const selectSpecialist = (specialist: SpecialistEntry) => {
    const readableName = specialist.type.split('_')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
    setDraft((current) => ({
      ...current,
      name: readableName + ' Agent',
      persona: specialist.type,
      systemPrompt: 'Role: ' + readableName + '\n\nPurpose: ' + specialist.purpose +
        '\n\nOperate only within selected tool permissions. Prefer read-only actions. ' +
        'Require human approval for external communication, financial changes and destructive actions.',
      allowedTools: [...DEFAULT_AGENT_TOOLS]
    }));
    setCreateError(null);
    setNotice('Loaded ' + readableName + ' as a starting template. Review its instructions and permissions before saving.');
    setCreateOpen(true);
  };

  const handleCreateAgent = async (event: FormEvent) => {
    event.preventDefault();
    if (savingAgent) return;
    setSavingAgent(true);
    setCreateError(null);
    setNotice(null);
    try {
      const payload = buildAiAgentPayload({ ...draft, models });
      const saved = await request<{ agent?: { id: string } }>('/api/ai/v2/agents', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      await queryClient.invalidateQueries({ queryKey: ['ai', 'v2', 'agents'] });
      if (saved.agent?.id) setSelectedAgentId(saved.agent.id);
      setDraft(INITIAL_DRAFT);
      setCreateOpen(false);
      setNotice('Agent configuration saved to this workspace.');
    } catch (error) {
      setCreateError(errorMessage(error));
    } finally {
      setSavingAgent(false);
    }
  };

  const handleExportAgent = async (agentId: string) => {
    setTransferBusy(true);
    setTransferError(null);
    try {
      const response = await request<{ bundle: Record<string, unknown> }>(
        '/api/ai/v2/agents/' + encodeURIComponent(agentId) + '/export'
      );
      const blob = new Blob([JSON.stringify(response.bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'operza-agent-' + agentId + '.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setNotice('Agent configuration exported. Workspace IDs, knowledge-source IDs and credentials are excluded.');
    } catch (error) {
      setTransferError(errorMessage(error));
    } finally {
      setTransferBusy(false);
    }
  };

  const handleImportAgent = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setTransferBusy(true);
    setTransferError(null);
    setNotice(null);
    try {
      if (file.size > 131_072) throw new Error('Agent bundle must be 128 KB or smaller.');
      const bundle = JSON.parse(await file.text());
      const saved = await request<{ agent?: { id: string; status: string } }>('/api/ai/v2/agents/import', {
        method: 'POST',
        body: JSON.stringify({ bundle })
      });
      await queryClient.invalidateQueries({ queryKey: ['ai', 'v2', 'agents'] });
      setNotice('Agent imported as a draft. Review its model, tools and workspace knowledge before activation.');
      if (saved.agent?.id) setVersionAgentId(saved.agent.id);
    } catch (error) {
      setTransferError(error instanceof SyntaxError ? 'The selected file is not valid JSON.' : errorMessage(error));
    } finally {
      setTransferBusy(false);
      event.target.value = '';
    }
  };

  const handleCreateMemory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (savingMemory) return;
    if (!memoryConsent) {
      setMemoryError('Explicit consent is required before saving an AI memory.');
      return;
    }
    setSavingMemory(true);
    setMemoryError(null);
    try {
      await request('/api/ai/v2/memories', {
        method: 'POST',
        body: JSON.stringify({
          scope: memoryScope,
          memoryKey: memoryKey.trim(),
          content: memoryContent.trim(),
          consentGranted: true
        })
      });
      await queryClient.invalidateQueries({ queryKey: ['ai', 'v2', 'memories'] });
      setMemoryKey('');
      setMemoryContent('');
      setMemoryConsent(false);
      setMemoryOpen(false);
      setNotice('Consent-backed memory saved.');
    } catch (error) {
      setMemoryError(errorMessage(error));
    } finally {
      setSavingMemory(false);
    }
  };

  const handleRunAgent = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedAgent || !agentPrompt.trim() || runningAgent) return;
    setRunningAgent(true);
    setAgentRunError(null);
    setAgentRunResult(null);
    try {
      const result = await request<any>(`/api/ai/v2/agents/${encodeURIComponent(selectedAgent.id)}/run`, {
        method: 'POST',
        body: JSON.stringify({
          messages: [{ role: 'user', content: agentPrompt.trim() }],
          approvalIds: pendingApprovalIds
        })
      });
      setAgentRunResult(result);
      setPendingApprovalIds([]);
      await queryClient.invalidateQueries({ queryKey: ['ai', 'v2', 'runs'] });
    } catch (error) {
      setAgentRunError(errorMessage(error));
    } finally {
      setRunningAgent(false);
    }
  };

  const handleToolApproval = async (toolCallId: string, decision: 'approve' | 'reject') => {
    try {
      const result = await request<any>('/api/ai/v2/tool-calls/' + encodeURIComponent(toolCallId) + '/' + decision, {
        method: 'POST',
        body: JSON.stringify({})
      });
      await queryClient.invalidateQueries({ queryKey: ['ai', 'v2', 'runs', selectedRunId] });
      if (decision === 'approve') {
        setPendingApprovalIds((current) => [...new Set([...current, toolCallId])]);
        setNotice('Approval recorded for this exact action. Re-run the same agent request to let the server use it once. No action has executed yet.');
      } else {
        setPendingApprovalIds((current) => current.filter((id) => id !== toolCallId));
        setNotice('Action rejected. No tool was executed.');
      }
      return result;
    } catch (error) {
      setAgentRunError(errorMessage(error));
    }
  };

  const handleCreateVoiceAgent = async () => {
    if (voiceBusy || !selectedVoiceModel || !voiceName.trim() || voicePrompt.trim().length < 1) return;
    setVoiceBusy(true);
    setVoiceError(null);
    setVoiceNotice(null);
    setVoiceTestResult(null);
    try {
      const result = await request<{ voiceAgent: any }>('/api/ai/v2/voice-agents', {
        method: 'POST',
        body: JSON.stringify({
          name: voiceName.trim(),
          description: voiceDescription.trim(),
          systemPrompt: voicePrompt.trim(),
          provider: selectedVoiceModel.provider,
          model: selectedVoiceModel.id,
          voiceId: 'alloy',
          language: voiceLanguage,
          channel: voiceChannel,
          status: 'draft',
          allowedTools: [],
          enabledFeatures: { transcription: true, recording: false, summaries: true },
          handoffPolicy: { enabled: true, target: 'human_queue' }
        })
      });
      await queryClient.invalidateQueries({ queryKey: ['ai', 'v2', 'voice-agents'] });
      setVoiceNotice('Voice Agent saved as a draft. Run the text simulation, then connect and verify a real speech and channel provider before activation.');
      if (result.voiceAgent?.id) setVoiceNotice('Voice Agent ' + result.voiceAgent.name + ' was saved as draft version ' + result.voiceAgent.version + '.');
    } catch (error) {
      setVoiceError(errorMessage(error));
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleVoiceTest = async (id: string) => {
    if (voiceBusy) return;
    setVoiceBusy(true);
    setVoiceError(null);
    setVoiceNotice(null);
    setVoiceTestResult(null);
    try {
      const result = await request<any>('/api/ai/v2/voice-agents/' + encodeURIComponent(id) + '/test', {
        method: 'POST',
        body: JSON.stringify({ prompt: voiceTestPrompt })
      });
      setVoiceTestResult(result);
      setVoiceNotice('Text simulation completed. This did not test microphone access, speech synthesis, a telephone call or channel delivery.');
      await queryClient.invalidateQueries({ queryKey: ['ai', 'v2', 'usage'] });
    } catch (error) {
      setVoiceError(errorMessage(error));
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleVoiceActivate = async (id: string) => {
    if (voiceBusy) return;
    setVoiceBusy(true);
    setVoiceError(null);
    setVoiceNotice(null);
    try {
      await request('/api/ai/v2/voice-agents/' + encodeURIComponent(id) + '/activate', {
        method: 'POST',
        body: '{}'
      });
      await queryClient.invalidateQueries({ queryKey: ['ai', 'v2', 'voice-agents'] });
      setVoiceNotice('Voice Agent activated with the verified provider and channel transport.');
    } catch (error) {
      setVoiceError(errorMessage(error));
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleSaveBudget = async (event: FormEvent) => {
    event.preventDefault();
    const monthlyBudget = Number(budgetDraft);
    const alertThreshold = Number(budgetAlertDraft);
    if (!Number.isFinite(monthlyBudget) || monthlyBudget < 0 || monthlyBudget > 9_000_000) {
      setBudgetError('Enter a monthly budget between $0 and $9,000,000.');
      return;
    }
    if (!Number.isInteger(alertThreshold) || alertThreshold < 1 || alertThreshold > 100) {
      setBudgetError('Alert threshold must be between 1 and 100 percent.');
      return;
    }
    setSavingBudget(true);
    setBudgetError(null);
    setBudgetNotice(null);
    try {
      await request('/api/ai/v2/budget', {
        method: 'PUT',
        body: JSON.stringify({
          monthlyBudgetMicrocents: Math.round(monthlyBudget * 1_000_000),
          alertThresholdPercent: alertThreshold,
          hardLimit: budgetHardLimitDraft
        })
      });
      await queryClient.invalidateQueries({ queryKey: ['ai', 'v2', 'usage'] });
      setBudgetNotice('Agency AI budget updated. The hard limit is enforced before saved-agent execution.');
    } catch (error) {
      setBudgetError(errorMessage(error));
    } finally {
      setSavingBudget(false);
    }
  };

  const handleRunEval = async () => {
    setEvalRunning(true);
    setEvalError(null);
    try {
      const result = await request<{ evalResult?: { passed: boolean; passedCases: number; totalCases: number } }>(
        '/api/ai/v2/evals/run',
        { method: 'POST', body: '{}' }
      );
      if (result?.evalResult) setEvalSummary(result.evalResult);
    } catch (error) {
      setEvalError(errorMessage(error));
    } finally {
      setEvalRunning(false);
    }
  };

  const toggleTool = (toolId: string) => {
    setDraft((current) => ({
      ...current,
      allowedTools: current.allowedTools.includes(toolId)
        ? current.allowedTools.filter((id) => id !== toolId)
        : [...current.allowedTools, toolId]
    }));
  };

  return (
    <section className="ai-studio" aria-label="AI Agent Studio">
      <div className="ai-studio__toolbar">
        <div>
          <div className="ai-studio__summary">
            <span>{agents.length} custom agents</span>
            <span>{models.length} listed models</span>
            <span>{runs.length} run records</span>
            <span>{memories.length} memories</span>
          </div>
          {persistence && (
            <div className="ai-studio__storage">
              Storage: <strong>{persistence.mode === 'postgres' ? 'PostgreSQL' : 'JSON fallback'}</strong>
              {storageUnavailable
                ? ' · Durable agent saving is unavailable in this mode.'
                : ' · Tenant-scoped persistence active.'}
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => { setCreateError(null); setCreateOpen((open) => !open); }}
        >
          {createOpen ? 'Close editor' : 'Create agent'}
        </button>
      </div>

      {storageUnavailable && (
        <div className="callout callout--warn" role="status">
          AI Studio records need PostgreSQL. You can inspect models and run local safety evaluations here,
          but agent configurations, run records and memory cannot be saved while this workspace uses JSON mode.
        </div>
      )}
      {notice && <div className="callout callout--info" role="status">{notice}</div>}

      <div className="ai-studio__tabs" role="tablist" aria-label="AI Studio sections">
        {TABS.map((item) => (
          <button
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? 'ai-studio__tab is-active' : 'ai-studio__tab'}
            key={item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'agents' && (
        <div className="ai-studio__content">
          {createOpen && (
            <form className="ai-studio__editor" onSubmit={handleCreateAgent}>
              <div className="ai-studio__editor-head">
                <div>
                  <h3>Agent configuration</h3>
                  <p>Define its role, model, instructions, execution limits and permitted tools.</p>
                </div>
                <Badge tone="blue">Bounded runtime</Badge>
              </div>
              <div className="ai-studio__form-grid">
                <label className="field">
                  <span>Agent name</span>
                  <input
                    className="input"
                    maxLength={80}
                    required
                    value={draft.name}
                    onChange={(event) => updateDraft({ name: event.target.value })}
                    placeholder="e.g. Lead qualification assistant"
                  />
                </label>
                <label className="field">
                  <span>Persona</span>
                  <select className="select" value={draft.persona}
                    onChange={(event) => updateDraft({ persona: event.target.value })}>
                    {['executive', 'sales', 'support', 'marketing', 'research', 'operations'].map((persona) => (
                      <option key={persona} value={persona}>{persona.replaceAll('_', ' ')}</option>
                    ))}
                  </select>
                </label>
                <label className="field ai-studio__field-wide">
                  <span>Model and provider</span>
                  <select className="select" value={draft.modelId}
                    onChange={(event) => updateDraft({ modelId: event.target.value })}>
                    {models.map((model) => (
                      <option key={model.modelId} value={model.modelId} disabled={model.readiness === 'unavailable'}>
                        {model.modelId} · {model.provider} · {model.readiness}
                      </option>
                    ))}
                  </select>
                  <small>{selectedModel?.paid
                    ? 'Paid provider model. Calls are subject to provider configuration and workspace budget.'
                    : 'Local deterministic model. Selecting it does not invoke a paid provider.'}</small>
                </label>
                <label className="field ai-studio__field-wide">
                  <span>System instructions</span>
                  <textarea className="textarea" rows={5} maxLength={20000}
                    value={draft.systemPrompt}
                    onChange={(event) => updateDraft({ systemPrompt: event.target.value })} />
                </label>
                <label className="field">
                  <span>Maximum steps per run</span>
                  <input className="input" type="number" min={1} max={25} value={draft.maxSteps}
                    onChange={(event) => updateDraft({ maxSteps: Number(event.target.value) })} />
                </label>
                <label className="field">
                  <span>Maximum tokens per run</span>
                  <input className="input" type="number" min={128} max={8192} step={128} value={draft.maxTokensPerRun}
                    onChange={(event) => updateDraft({ maxTokensPerRun: Number(event.target.value) })} />
                </label>
              </div>
              <div className="ai-studio__permissions">
                <div>
                  <h4>Permitted tools</h4>
                  <p>Tools are allowlisted per agent. Financial actions remain subject to admin authorization and separate human approval.</p>
                </div>
                <div className="ai-studio__tool-list">
                  {AI_AGENT_TOOL_OPTIONS.map((tool) => (
                    <label className="ai-studio__tool" key={tool.id}>
                      <input type="checkbox" checked={draft.allowedTools.includes(tool.id)}
                        onChange={() => toggleTool(tool.id)} />
                      <span><strong>{tool.label}</strong><small>{tool.risk} · {tool.description}</small></span>
                    </label>
                  ))}
                </div>
              </div>
              {createError && <div className="callout callout--danger" role="alert">{createError}</div>}
              <div className="ai-studio__actions">
                <button type="button" className="btn btn--ghost" onClick={() => setCreateOpen(false)} disabled={savingAgent}>Cancel</button>
                <button type="submit" className="btn btn--primary"
                  disabled={savingAgent || storageUnavailable || !selectedModel || selectedModel.readiness === 'unavailable'}>
                  {savingAgent ? 'Saving…' : 'Save agent'}
                </button>
              </div>
            </form>
          )}

          <div className="ai-studio__section-head">
            <div><h3>Workspace agents</h3><p>Saved agent records in the active agency and location.</p></div>
            <div className="row" style={{ gap: 8 }}>
              <label className="btn btn--secondary btn--sm" style={{ position: 'relative', overflow: 'hidden' }}>
                {transferBusy ? 'Working…' : 'Import JSON'}
                <input
                  type="file"
                  accept=".json,application/json"
                  aria-label="Import agent bundle"
                  disabled={transferBusy || storageUnavailable}
                  onChange={(event) => void handleImportAgent(event)}
                  style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
                />
              </label>
              {agentsQuery.isLoading && <Badge>Loading…</Badge>}
            </div>
          </div>
          {transferError && <div className="callout callout--danger" role="alert">{transferError}</div>}
          {agentsQuery.isError ? (
            <div className="callout callout--danger">Could not load agent records. Check the API connection and refresh.</div>
          ) : agents.length === 0 ? (
            <EmptyState icon={<Icon name="bot" size={18} />} title="No custom agents yet" text="Create a bounded agent or start from a specialist template below." />
          ) : (
            <div className="ai-studio__cards">
              {agents.map((agent) => {
                const tools = parseAllowedTools(agent.allowed_tools);
                return (
                  <article className="ai-studio__agent" key={agent.id}>
                    <div className="ai-studio__agent-top">
                      <div><h4>{agent.name}</h4><p>{agent.persona} · {agent.provider} / {agent.model}</p></div>
                      <Badge tone={agent.status === 'active' ? 'green' : 'default'}>{agent.status}</Badge>
                    </div>
                    <div className="ai-studio__agent-meta">
                      <span>{agent.max_steps} max steps</span>
                      <span>{agent.max_tokens_per_run ?? '—'} max tokens</span>
                      <span>v{agent.version ?? 1}</span>
                    </div>
                    <div className="ai-studio__chips">
                      {tools.length
                        ? tools.map((tool) => <Badge key={tool}>{tool}</Badge>)
                        : <span className="ai-studio__muted">No tool allowlist recorded</span>}
                    </div>
                    <div className="ai-studio__muted">Created {dateLabel(agent.created_at)}</div>
                    <div className="row" style={{ gap: 8, marginTop: 10 }}>
                      <button type="button" className="btn btn--sm" disabled={transferBusy} onClick={() => void handleExportAgent(agent.id)}>Export</button>
                      <button type="button" className="btn btn--sm" onClick={() => setVersionAgentId((current) => current === agent.id ? '' : agent.id)}>
                        {versionAgentId === agent.id ? 'Hide versions' : 'Versions'}
                      </button>
                    </div>
                    {versionAgentId === agent.id && (
                      <div className="stack" style={{ gap: 8, marginTop: 10 }}>
                        <strong>Configuration history</strong>
                        {versionsQuery.isLoading ? <span className="ai-studio__muted">Loading versions…</span> : null}
                        {versionsQuery.isError ? <span className="ai-studio__muted">Version history is unavailable.</span> : null}
                        {(versionsQuery.data?.versions || []).map((version) => (
                          <div className="row row--between" key={version.id}>
                            <span>Version {version.version}</span>
                            <span className="ai-studio__muted">{dateLabel(version.created_at)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          <form className="ai-studio__editor ai-studio__run-agent" onSubmit={handleRunAgent}>
            <div className="ai-studio__section-head">
              <div><h3>Run a workspace agent</h3><p>Send a task to a saved agent. Tool use is bounded by its saved allowlist and server-side permissions.</p></div>
              <Badge tone="blue">Live bounded execution</Badge>
            </div>
            <div className="ai-studio__form-grid">
              <label className="field">
                <span>Agent</span>
                <select className="select" value={selectedAgentId}
                  onChange={(event) => { setSelectedAgentId(event.target.value); setAgentRunResult(null); }}>
                  <option value="">Choose a saved agent</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id} disabled={agent.status !== 'active'}>
                      {agent.name} · {agent.status}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field ai-studio__field-wide">
                <span>Task or instruction</span>
                <textarea className="textarea" rows={3} maxLength={16000} required
                  value={agentPrompt} onChange={(event) => setAgentPrompt(event.target.value)}
                  placeholder="For example: Search the contacts for Jane Doe and summarise the matching records." />
              </label>
            </div>
            <div className="ai-studio__actions">
              <span className="ai-studio__muted">
                {selectedAgent ? `${parseAllowedTools(selectedAgent.allowed_tools).length} permitted tools · ${selectedAgent.max_steps} steps maximum` : 'Select an active saved agent to run a task.'}
              </span>
              <button type="submit" className="btn btn--primary"
                disabled={!selectedAgent || !agentPrompt.trim() || runningAgent || storageUnavailable}>
                {runningAgent ? 'Running agent…' : 'Run agent'}
              </button>
            </div>
            {agentRunError && <div className="callout callout--danger" role="alert">{agentRunError}</div>}
            {agentRunResult?.result && (
              <div className="ai-studio__run-result" role="status">
                <div className="ai-studio__agent-top">
                  <strong>Agent response</strong>
                  <Badge tone={agentRunResult.result.status === 'completed' ? 'green' : agentRunResult.result.status === 'awaiting_approval' ? 'amber' : 'default'}>
                    {agentRunResult.result.status}
                  </Badge>
                </div>
                <p>{agentRunResult.result.content || agentRunResult.result.message || 'The run completed without a text response.'}</p>
                {(agentRunResult.result.toolCalls || []).length > 0 && (
                  <div className="ai-studio__run-list">
                    {agentRunResult.result.toolCalls.map((call: any, index: number) => (
                      <div className="ai-studio__run" key={call.toolId + '-' + index}>
                        <div><strong>{call.toolId}</strong><div className="ai-studio__muted">{call.code || call.message || 'Tool execution recorded'}</div></div>
                        <Badge tone={call.status === 'executed' ? 'green' : call.status === 'proposal_required' ? 'amber' : 'red'}>{call.status}</Badge>
                      </div>
                    ))}
                  </div>
                )}
                {agentRunResult.result.status === 'awaiting_approval' && (
                  <div className="callout callout--warn">One or more actions are waiting for a separate human approval. They have not been executed.</div>
                )}
              </div>
            )}
          </form>

          <div className="ai-studio__section-head ai-studio__section-head--spaced">
            <div><h3>Specialist starting points</h3><p>Templates seed instructions only. Review tools and permissions before saving.</p></div>
          </div>
          <div className="ai-studio__cards">
            {(specialistsQuery.data?.specialists || []).map((specialist) => (
              <article className="ai-studio__template" key={specialist.type}>
                <div className="ai-studio__agent-top">
                  <h4>{specialist.type.replaceAll('_', ' ')}</h4>
                  <Badge tone="blue">{specialist.approvalPolicy}</Badge>
                </div>
                <p>{specialist.purpose}</p>
                <div className="ai-studio__muted">Suggested tools: {specialist.allowedTools.join(', ') || 'None'}</div>
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => selectSpecialist(specialist)}>Use template</button>
              </article>
            ))}
          </div>
        </div>
      )}

      {tab === 'models' && (
        <div className="ai-studio__content">
          <div className="ai-studio__section-head">
            <div><h3>Model gateway</h3><p>Unavailable models cannot be selected for a new agent.</p></div>
            {modelsQuery.isLoading && <Badge>Loading…</Badge>}
          </div>
          {modelsQuery.isError ? (
            <div className="callout callout--danger">Model registry could not be loaded.</div>
          ) : (
            <div className="ai-studio__cards">
              {models.map((model) => (
                <article className="ai-studio__model" key={model.modelId}>
                  <div className="ai-studio__agent-top">
                    <div><h4>{model.modelId}</h4><p>{model.provider} · {model.contextWindow.toLocaleString()} context tokens</p></div>
                    <Badge tone={model.readiness === 'operationally_verified' ? 'green' : model.readiness === 'unavailable' ? 'red' : 'amber'}>{model.readiness}</Badge>
                  </div>
                  <div className="ai-studio__agent-meta">
                    <span>{model.paid ? 'Paid provider' : 'Local / no provider charge'}</span>
                    <span>{model.toolCalling ? 'Tool calling' : 'No tool calling'}</span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'runs' && (
        <div className="ai-studio__content">
          <div className="callout callout--info">
            This history includes bounded execution records and older plan-only records. Inspect each status and tool trace; a validated plan is not proof that its actions executed.
          </div>
          {runsQuery.isError ? (
            <div className="callout callout--danger">Run history could not be loaded.</div>
          ) : runs.length === 0 ? (
            <EmptyState icon={<Icon name="activity" size={18} />} title="No run records yet" text="Validated run plans and cost records appear here when recorded." />
          ) : (
            <div className="ai-studio__run-list">
              {runs.map((run) => (
                <article className="ai-studio__run" key={run.id}>
                  <div>
                    <strong>{run.model}</strong>
                    <div className="ai-studio__muted">{dateLabel(run.created_at)} · {run.steps_count} execution steps</div>
                    {run.error_code && <div className="ai-studio__muted">Error: {run.error_code}</div>}
                  </div>
                  <div className="ai-studio__run-meta">
                    <Badge tone={run.status === 'completed' ? 'green' : run.status === 'running' ? 'amber' : 'default'}>{run.status}</Badge>
                    <span>{formatMicrocentsUsd(run.estimated_cost_microcents)}</span>
                    <button type="button" className="btn btn--sm" onClick={() => { setSelectedRunId(run.id); if (run.agent_id) setSelectedAgentId(run.agent_id); }}>
                      Inspect
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {selectedRunId && (
            <section className="ai-studio__editor" aria-label="Selected execution details">
              <div className="ai-studio__editor-head">
                <div>
                  <h3>Execution details</h3>
                  <p className="ai-studio__muted">Run ID: {selectedRunId}</p>
                </div>
                <button type="button" className="btn btn--sm" onClick={() => setSelectedRunId('')}>Close</button>
              </div>
              {runDetailQuery.isLoading ? (
                <div className="ai-studio__muted">Loading execution trace…</div>
              ) : runDetailQuery.isError ? (
                <div className="callout callout--danger" role="alert">Execution details could not be loaded.</div>
              ) : runDetailQuery.data ? (
                <div className="stack" style={{ gap: 12 }}>
                  <div className="ai-studio__summary">
                    <span>Status: {runDetailQuery.data.run?.status || 'unknown'}</span>
                    <span>Provider: {runDetailQuery.data.run?.provider || 'unknown'}</span>
                    <span>Model: {runDetailQuery.data.run?.model || 'unknown'}</span>
                    <span>Duration: {Number(runDetailQuery.data.run?.duration_ms || 0)} ms</span>
                  </div>
                  {runDetailQuery.data.plan && (
                    <div>
                      <strong>Plan · {runDetailQuery.data.plan.objective}</strong>
                      <pre className="note" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                        {JSON.stringify(runDetailQuery.data.plan.steps_json, null, 2)}
                      </pre>
                    </div>
                  )}
                  <div>
                    <strong>Tool calls ({runDetailQuery.data.toolCalls?.length || 0})</strong>
                    {(runDetailQuery.data.toolCalls || []).length === 0 ? (
                      <p className="ai-studio__muted">No tool calls were recorded.</p>
                    ) : (
                      <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                        {runDetailQuery.data.toolCalls.map((call: any) => (
                          <article className="card" key={call.id} style={{ padding: 10 }}>
                            <div className="row row--between">
                              <strong>{call.tool_name}</strong>
                              <Badge tone={call.status === 'executed' ? 'green' : call.status === 'proposal_required' ? 'amber' : 'default'}>{call.status}</Badge>
                            </div>
                            <div className="ai-studio__muted">{call.risk_level} · {Number(call.duration_ms || 0)} ms</div>
                            {call.approval_status === 'pending' && (
                              <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                                <div className="callout callout--warn">
                                  This exact tool request is waiting for approval. Approval expires automatically and does not execute it immediately.
                                </div>
                                <div className="row" style={{ gap: 8 }}>
                                  <button type="button" className="btn btn--sm btn--primary" onClick={() => void handleToolApproval(call.id, 'approve')}>Approve once</button>
                                  <button type="button" className="btn btn--sm btn--secondary" onClick={() => void handleToolApproval(call.id, 'reject')}>Reject</button>
                                </div>
                              </div>
                            )}
                            {call.approval_status === 'approved' && (
                              <div className="ai-studio__muted">Approved for one exact-argument execution. Re-run the same request to consume it.</div>
                            )}
                            {call.approval_status === 'consumed' && (
                              <div className="ai-studio__muted">Approval consumed. Inspect the subsequent run for the execution result.</div>
                            )}
                            <pre className="note" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                              {JSON.stringify({ input: call.input_summary, output: call.output_summary }, null, 2)}
                            </pre>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <strong>Usage records ({runDetailQuery.data.usage?.length || 0})</strong>
                    <pre className="note" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      {JSON.stringify(runDetailQuery.data.usage || [], null, 2)}
                    </pre>
                  </div>
                </div>
              ) : null}
            </section>
          )}
        </div>
      )}

      {tab === 'voice' && (
        <div className="ai-studio__content">
          <div className="ai-studio__section-head">
            <div>
              <h3>Voice Agents</h3>
              <p>Configure the agent's instructions, voice, preferred model, channel and human handoff policy. New agents are drafts.</p>
            </div>
            <Badge tone="amber">Live transport not connected</Badge>
          </div>

          <div className="ai-studio__editor">
            <div className="ai-studio__editor-head">
              <div>
                <h3>Create a Voice Agent</h3>
                <p>Choose any executable text model for a draft and text simulation. Live voice activation separately requires a verified audio model and channel transport.</p>
              </div>
            </div>
            <div className="ai-studio__form-grid">
              <label className="field">
                <span>Agent name</span>
                <input className="input" maxLength={80} value={voiceName} onChange={(event) => setVoiceName(event.target.value)} />
              </label>
              <label className="field">
                <span>Preferred model</span>
                <select className="select" value={selectedVoiceModel ? selectedVoiceModel.provider + '|' + selectedVoiceModel.id : ''} onChange={(event) => setVoiceModelKey(event.target.value)} disabled={availableVoiceModels.length === 0}>
                  {availableVoiceModels.length === 0 && <option value="">No available text model</option>}
                  {availableVoiceModels.map((model) => (
                    <option key={model.provider + ':' + model.id} value={model.provider + '|' + model.id}>
                      {model.provider} · {model.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Channel</span>
                <select className="select" value={voiceChannel} onChange={(event) => setVoiceChannel(event.target.value as 'web' | 'phone' | 'sip' | 'whatsapp')}>
                  <option value="web">Website widget</option>
                  <option value="phone">Phone</option>
                  <option value="sip">SIP</option>
                  <option value="whatsapp">WhatsApp</option>
                </select>
              </label>
              <label className="field">
                <span>Language tag</span>
                <input className="input" maxLength={35} value={voiceLanguage} onChange={(event) => setVoiceLanguage(event.target.value)} placeholder="en, en-US, ur-PK…" />
              </label>
              <label className="field ai-studio__field-wide">
                <span>Description</span>
                <input className="input" maxLength={500} value={voiceDescription} onChange={(event) => setVoiceDescription(event.target.value)} />
              </label>
              <label className="field ai-studio__field-wide">
                <span>System instructions</span>
                <textarea className="textarea" rows={4} maxLength={20000} value={voicePrompt} onChange={(event) => setVoicePrompt(event.target.value)} />
              </label>
            </div>
            <div className="ai-studio__actions">
              <span className="ai-studio__muted">Voice: alloy · Recording disabled by default · Human handoff enabled</span>
              <button type="button" className="btn btn--primary" disabled={voiceBusy || !selectedVoiceModel || !voiceName.trim() || !voicePrompt.trim()} onClick={() => void handleCreateVoiceAgent()}>
                {voiceBusy ? 'Saving…' : 'Save Voice Agent draft'}
              </button>
            </div>
          </div>

          <div className="ai-studio__editor">
            <div className="ai-studio__section-head">
              <div><h3>Channel readiness</h3><p>Activation is blocked until a live audio-capable model and a real transport adapter are verified.</p></div>
            </div>
            <div className="ai-studio__summary">
              {(['web', 'phone', 'sip', 'whatsapp'] as const).map((channel) => (
                <span key={channel}>{channel.toUpperCase()}: {voiceAgentsQuery.data?.channels?.[channel] ? 'Connected' : 'Not connected'}</span>
              ))}
            </div>
            {availableVoiceModels.length === 0 && (
              <div className="callout callout--warn" role="status" style={{ marginTop: 10 }}>
                No executable text-generation model is available for simulation. A configured API key alone is not enough; the server requires an actual provider adapter.
              </div>
            )}
          </div>

          {voiceError && <div className="callout callout--danger" role="alert">{voiceError}</div>}
          {voiceNotice && <div className="callout callout--info" role="status">{voiceNotice}</div>}
          {voiceTestResult && (
            <section className="ai-studio__editor" aria-label="Voice Agent text test result">
              <strong>Text-only simulation result</strong>
              <p>{voiceTestResult.response}</p>
              <div className="ai-studio__muted">{voiceTestResult.message}</div>
            </section>
          )}

          <div className="ai-studio__section-head">
            <div><h3>Saved Voice Agents</h3><p>Workspace-specific configurations, versioned and inactive until verified.</p></div>
            {voiceAgentsQuery.isLoading && <Badge>Loading…</Badge>}
          </div>
          {voiceAgentsQuery.isError ? (
            <div className="callout callout--danger" role="alert">Voice Agent configurations could not be loaded.</div>
          ) : voiceAgents.length === 0 ? (
            <EmptyState icon={<Icon name="mic" size={18} />} title="No Voice Agents yet" text="Create a draft above. Live audio and telephony activation will remain unavailable until providers are connected." />
          ) : (
            <div className="ai-studio__agent-list">
              {voiceAgents.map((voiceAgent) => (
                <article className="ai-studio__agent" key={voiceAgent.id}>
                  <div className="ai-studio__agent-top">
                    <strong>{voiceAgent.name}</strong>
                    <Badge tone={voiceAgent.status === 'active' ? 'green' : voiceAgent.status === 'disabled' ? 'red' : 'amber'}>{voiceAgent.status}</Badge>
                  </div>
                  <div className="ai-studio__muted">
                    {voiceAgent.provider} · {voiceAgent.model} · {voiceAgent.channel} · {voiceAgent.language} · Version {voiceAgent.version}
                  </div>
                  <p>{voiceAgent.description}</p>
                  <div className="grid grid--2" style={{ marginTop: 10 }}>
                    <label className="field">
                      <span>Test prompt</span>
                      <input className="input" value={voiceTestPrompt} maxLength={2000} onChange={(event) => setVoiceTestPrompt(event.target.value)} />
                    </label>
                    <div className="row" style={{ alignItems: 'end', gap: 8 }}>
                      <button type="button" className="btn btn--secondary btn--sm" disabled={voiceBusy || !voiceTestPrompt.trim()} onClick={() => void handleVoiceTest(voiceAgent.id)}>Text test</button>
                      <button type="button" className="btn btn--sm" disabled={voiceBusy || voiceAgent.status === 'active' || !voiceAgentsQuery.data?.channels?.[voiceAgent.channel]} onClick={() => void handleVoiceActivate(voiceAgent.id)}>Activate</button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'memory' && (
        <div className="ai-studio__content">
          <div className="ai-studio__section-head">
            <div><h3>Workspace and personal memory</h3><p>Memory is tenant-scoped and requires explicit consent when created.</p></div>
            <button type="button" className="btn btn--secondary btn--sm"
              onClick={() => { setMemoryError(null); setMemoryOpen((open) => !open); }}>
              {memoryOpen ? 'Close' : 'Add memory'}
            </button>
          </div>
          {memoryOpen && (
            <form className="ai-studio__editor" onSubmit={handleCreateMemory}>
              <div className="ai-studio__form-grid">
                <label className="field">
                  <span>Memory key</span>
                  <input className="input" maxLength={120} required value={memoryKey}
                    onChange={(event) => setMemoryKey(event.target.value)} placeholder="e.g. preferred_reply_tone" />
                </label>
                <label className="field">
                  <span>Memory scope</span>
                  <select className="select" value={memoryScope}
                    onChange={(event) => setMemoryScope(event.target.value as 'user' | 'agency')}>
                    <option value="user">Personal to this user</option>
                    <option value="agency">Shared with this agency workspace</option>
                  </select>
                </label>
                <label className="field ai-studio__field-wide">
                  <span>Memory content</span>
                  <textarea className="textarea" rows={3} maxLength={4000} required value={memoryContent}
                    onChange={(event) => setMemoryContent(event.target.value)} />
                </label>
              </div>
              <label className="ai-studio__consent">
                <input type="checkbox" checked={memoryConsent} onChange={(event) => setMemoryConsent(event.target.checked)} />
                I consent to save this information in AI memory for the selected scope.
              </label>
              {memoryError && <div className="callout callout--danger" role="alert">{memoryError}</div>}
              <div className="ai-studio__actions">
                <button type="button" className="btn btn--ghost" onClick={() => setMemoryOpen(false)} disabled={savingMemory}>Cancel</button>
                <button type="submit" className="btn btn--primary"
                  disabled={savingMemory || storageUnavailable || !memoryConsent || !memoryKey.trim() || !memoryContent.trim()}>
                  {savingMemory ? 'Saving…' : 'Save consented memory'}
                </button>
              </div>
            </form>
          )}
          {memoriesQuery.isError ? (
            <div className="callout callout--danger">Memory list could not be loaded.</div>
          ) : memories.length === 0 ? (
            <EmptyState icon={<Icon name="brain" size={18} />} title="No memory records" text="Save an explicit, consented note to create a user or agency memory." />
          ) : (
            <div className="ai-studio__memory-list">
              {memories.map((memory) => (
                <article className="ai-studio__memory" key={memory.id}>
                  <div className="ai-studio__agent-top"><strong>{memory.memory_key}</strong><Badge>{memory.scope}</Badge></div>
                  <p>{memory.content}</p>
                  <div className="ai-studio__muted">
                    Saved {dateLabel(memory.created_at)}
                    {memory.expires_at ? ' · Expires ' + dateLabel(memory.expires_at) : ''}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'evals' && (
        <div className="ai-studio__content">
          <section className="ai-studio__editor ai-studio__budget">
            <div className="ai-studio__section-head">
              <div><h3>Agency AI usage &amp; budget</h3><p>Shared monthly usage across every workspace in this agency. Values persist in PostgreSQL.</p></div>
              <Badge tone={governance && governance.usagePercent >= governance.alertThresholdPercent ? 'amber' : 'green'}>
                {governance ? governance.usagePercent.toFixed(1) + '% used' : 'Loading usage'}
              </Badge>
            </div>
            {governance ? (
              <>
                <div className="ai-studio__usage-grid">
                  <div><span>Spent this month</span><strong>{formatMicrocentsUsd(governance.spentMicrocents)}</strong></div>
                  <div><span>Monthly allowance</span><strong>{formatMicrocentsUsd(governance.monthlyBudgetMicrocents)}</strong></div>
                  <div><span>Remaining</span><strong>{formatMicrocentsUsd(governance.remainingMicrocents)}</strong></div>
                </div>
                <div className="ai-studio__usage-track" role="progressbar" aria-valuemin={0} aria-valuemax={100}
                  aria-valuenow={Math.min(100, governance.usagePercent)} aria-label="Agency AI budget usage">
                  <span style={{ width: Math.min(100, governance.usagePercent) + '%' }} />
                </div>
                <div className="ai-studio__muted">
                  {governance.events} recorded requests · {governance.inputTokens.toLocaleString()} input tokens · {governance.outputTokens.toLocaleString()} output tokens · {governance.voiceSeconds.toLocaleString()} voice seconds
                </div>
              </>
            ) : (
              <div className="callout callout--warn">Usage is unavailable until PostgreSQL and the AI usage governance migration are ready.</div>
            )}
            <form onSubmit={handleSaveBudget} className="ai-studio__form-grid" style={{ marginTop: 14 }}>
              <label className="field"><span>Monthly budget (USD)</span><input className="input" type="number" min="0" max="9000000" step="0.01" value={budgetDraft} onChange={(event) => setBudgetDraft(event.target.value)} /></label>
              <label className="field"><span>Alert threshold (%)</span><input className="input" type="number" min="1" max="100" step="1" value={budgetAlertDraft} onChange={(event) => setBudgetAlertDraft(event.target.value)} /></label>
              <label className="field ai-studio__field-wide">
                <span className="ai-studio__checkbox"><input type="checkbox" checked={budgetHardLimitDraft} onChange={(event) => setBudgetHardLimitDraft(event.target.checked)} /> Block new agent runs at the monthly limit</span>
              </label>
              <div className="ai-studio__field-wide ai-studio__actions">
                {budgetError && <span className="callout callout--danger" role="alert">{budgetError}</span>}
                {budgetNotice && <span className="callout callout--success" role="status">{budgetNotice}</span>}
                <button type="submit" className="btn btn--primary" disabled={savingBudget || storageUnavailable}>
                  {savingBudget ? 'Saving budget…' : 'Save agency AI budget'}
                </button>
              </div>
            </form>
          </section>
          <div className="ai-studio__section-head">
            <div><h3>Deterministic safety evaluation</h3><p>Run the built-in evaluation suite before relying on agent behaviour.</p></div>
            <button type="button" className="btn btn--primary" onClick={handleRunEval} disabled={evalRunning}>
              {evalRunning ? 'Running evaluations…' : 'Run evaluation suite'}
            </button>
          </div>
          {evalError && <div className="callout callout--danger" role="alert">{evalError}</div>}
          {evalSummary && (
            <div className="ai-studio__eval-result">
              <Badge tone={evalSummary.passed ? 'green' : 'red'}>{evalSummary.passed ? 'Passed' : 'Failed'}</Badge>
              <strong>{evalSummary.passedCases} / {evalSummary.totalCases} cases passed</strong>
            </div>
          )}
          {!evalSummary && (
            <EmptyState icon={<Icon name="shield-check" size={18} />} title="No evaluation run in this session" text="The evaluation endpoint runs deterministic policy and agent-plan checks." />
          )}
        </div>
      )}
    </section>
  );
}
