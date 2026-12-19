import { useState, useEffect, useRef, type ChangeEvent, type ReactElement } from 'react';
import { api, request } from '../lib/api';
import { simulateWorkflowActions } from '../../../../packages/workflow-engine/src/simulation.mjs';
import { exportWorkflowPackage, importWorkflowPackage } from '../../../../packages/workflow-engine/src/workflow-package.mjs';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { Badge, EmptyState, StatusBadge, Switch } from '../components/ui';
import { WorkflowCanvas } from '../components/WorkflowCanvas';
import { WorkflowOperationsPanel } from '../components/WorkflowOperationsPanel';
import { num, pct } from '../lib/format';
import { uid, useStore } from '../lib/store';
import type {
  ConditionField,
  ConditionOperator,
  ConditionRule,
  Contact,
  Workflow,
  WorkflowAction,
  WorkflowRun,
  WorkflowStepConfig,
  WorkflowTrigger,
  WorkflowTriggerKind,
} from '../lib/types';

const ACTION_ICON: Record<WorkflowAction['kind'], string> = {
  sms: 'message',
  email: 'mail',
  whatsapp: 'message',
  wait: 'wait',
  tag: 'tag',
  task: 'task',
  webhook: 'webhook',
  condition: 'condition',
  ai_classify: 'sparkles',
  ai_extract: 'sparkles',
  ai_generate: 'sparkles',
  ai_agent: 'sparkles',
  switch: 'condition',
  code: 'zap',
  merge: 'workflow',
  sub_workflow: 'repeat',
  loop_items: 'repeat',
  data_filter: 'condition',
  split_test: 'condition',
  set_variable: 'zap',
  math: 'zap',
  lead_score: 'sparkles',
  internal_notification: 'bell',
  zapier: 'zap',
  hubspot_contact_sync: 'plug',
  error_trigger: 'shield',
};

const KINDS: Array<{ value: WorkflowAction['kind']; label: string; defaultLabel: string }> = [
  { value: 'email', label: 'Send email', defaultLabel: 'Send email' },
  { value: 'sms', label: 'Send SMS', defaultLabel: 'Send SMS' },
  { value: 'whatsapp', label: 'Send WhatsApp', defaultLabel: 'Send WhatsApp message' },
  { value: 'wait', label: 'Wait / Delay', defaultLabel: 'Wait step' },
  { value: 'tag', label: 'Apply tag', defaultLabel: 'Apply tag' },
  { value: 'task', label: 'Create task', defaultLabel: 'Create follow-up task' },
  { value: 'webhook', label: 'Webhook (Outbound)', defaultLabel: 'POST to endpoint' },
  { value: 'condition', label: 'If / else Branch', defaultLabel: 'Check condition rules' },
  { value: 'switch', label: 'Switch / Multi-Router', defaultLabel: 'Multi-branch router' },
  { value: 'loop_items', label: 'Loop Over Items (Batch)', defaultLabel: 'Iterate array in batches' },
  { value: 'data_filter', label: 'Data Filter', defaultLabel: 'Filter array items by condition' },
  { value: 'split_test', label: 'Split Test (A/B)', defaultLabel: 'Split execution traffic' },
  { value: 'set_variable', label: 'Set Variable', defaultLabel: 'Extract and compute variables' },
  { value: 'math', label: 'Math Calculator', defaultLabel: 'Compute arithmetic operations' },
  { value: 'lead_score', label: 'Lead Scoring', defaultLabel: 'Increment contact lead score' },
  { value: 'internal_notification', label: 'Team Notification', defaultLabel: 'Dispatch internal alert' },
  { value: 'sub_workflow', label: 'Execute Sub-Workflow', defaultLabel: 'Call modular child workflow' },
  { value: 'zapier', label: 'Zapier REST Hook', defaultLabel: 'Trigger Zapier webhook' },
  { value: 'hubspot_contact_sync', label: 'HubSpot Contact Sync', defaultLabel: 'Sync contact to HubSpot' },
  { value: 'code', label: 'Custom Code (JS Sandbox)', defaultLabel: 'Transform data with JS' },
  { value: 'error_trigger', label: 'Error Boundary Handler', defaultLabel: 'Catch execution errors' },
  { value: 'ai_classify', label: 'AI Cognitive Classifier', defaultLabel: 'Classify text or intent' },
  { value: 'ai_extract', label: 'AI Entity Extraction', defaultLabel: 'Extract structured JSON entities' },
  { value: 'ai_generate', label: 'AI Content Generation', defaultLabel: 'Generate Copilot response' },
  { value: 'ai_agent', label: 'AI Agent / Copilot Swarm', defaultLabel: 'Execute Copilot AI agent' },
  { value: 'merge', label: 'Merge Streams', defaultLabel: 'Merge execution branches' },
];

const TRIGGER_KINDS: Array<{ value: WorkflowTriggerKind; label: string }> = [
  { value: 'form', label: 'Form submitted' },
  { value: 'tag', label: 'Tag added' },
  { value: 'appointment', label: 'Appointment booked' },
  { value: 'invoice', label: 'Invoice overdue' },
  { value: 'payment', label: 'Payment received' },
  { value: 'webhook', label: 'Inbound webhook' },
  { value: 'schedule', label: 'Schedule (Cron)' },
  { value: 'workflow_error', label: 'Workflow Error / Boundary' },
];

const TRIGGER_ICON: Record<WorkflowTriggerKind, string> = {
  form: 'clipboard',
  tag: 'tag',
  appointment: 'calendar',
  invoice: 'dollar',
  payment: 'wallet',
  webhook: 'webhook',
  schedule: 'clock',
  workflow_error: 'shield',
};

const TRIGGER_HINT: Record<WorkflowTriggerKind, string> = {
  form: 'Starts when a contact submits the chosen form.',
  tag: 'Starts when the tag is added to a contact.',
  appointment: 'Starts when an appointment is booked on any calendar.',
  invoice: 'Starts when an invoice becomes overdue.',
  payment: 'Starts when a payment is recorded.',
  webhook: 'Starts when an outside system posts to your workspace URL.',
  schedule: 'Starts on a repeating interval for every enrolled contact.',
  workflow_error: 'Starts when a workflow encounters an unhandled runtime error.',
};

const FIELD_LABELS: Record<ConditionField, string> = {
  tag: 'Contact tag',
  status: 'Contact status',
  company: 'Company',
  email: 'Email',
};

const OPERATOR_LABELS: Record<ConditionOperator, string> = {
  is: 'is',
  is_not: 'is not',
  contains: 'contains',
};

const STATUS_VALUES: Contact['status'][] = ['lead', 'customer', 'cold'];

function unitName(unit: WorkflowTrigger['unit']): string {
  const value = unit ?? 'days';
  return value === 'days' ? 'day' : value === 'hours' ? 'hour' : 'minute';
}

function triggerText(trigger: WorkflowTrigger): string {
  switch (trigger.kind) {
    case 'form':
      return `Form submitted · ${trigger.detail || 'any form'}`;
    case 'tag':
      return `Tag added · ${trigger.detail || 'any tag'}`;
    case 'webhook':
      return `Inbound webhook · /${(trigger.detail ?? '').replace(/^\/+/, '') || 'hook'}`;
    case 'schedule': {
      const every = trigger.every ?? 1;
      const unit = unitName(trigger.unit);
      return `Every ${every} ${every === 1 ? unit : `${unit}s`}`;
    }
    case 'appointment':
      return 'Appointment booked';
    case 'invoice':
      return 'Invoice overdue';
    case 'payment':
      return 'Payment received';
    case 'workflow_error':
      return 'Workflow error boundary';
    default:
      return 'Workflow trigger';
  }
}

function delayText(hours?: number): string {
  if (!hours) return 'No delay set';
  if (hours % 24 === 0) {
    const days = hours / 24;
    return `${days} day${days === 1 ? '' : 's'}`;
  }
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

function ruleText(rule?: ConditionRule): string {
  if (!rule) return 'No rule set';
  return `${FIELD_LABELS[rule.field]} ${OPERATOR_LABELS[rule.operator]} ${rule.value || 'â€¦'}`;
}

function stepMeta(step: WorkflowAction): string {
  switch (step.kind) {
    case 'wait':
      return `wait Â· ${delayText(step.delayHours)}`;
    case 'webhook':
      return `webhook Â· ${step.config?.url ? `${step.config.method ?? 'POST'} ${step.config.url}` : 'no endpoint'}`;
    case 'tag':
      return `tag Â· ${step.config?.tag ?? 'not set'}`;
    case 'task':
      return `task Â· due in ${step.config?.dueInDays ?? 0} day${(step.config?.dueInDays ?? 0) === 1 ? '' : 's'}`;
    case 'condition':
      return `if ${ruleText(step.config?.rule)}`;
    default:
      return step.kind;
  }
}

function countSteps(actions: WorkflowAction[]): number {
  return actions.reduce((total, step) => total + 1 + countSteps(step.yes ?? []) + countSteps(step.no ?? []), 0);
}

function simulateRun(flow: Workflow, contact: Contact): WorkflowRun {
  const simulation = simulateWorkflowActions(flow.actions, contact);

  return {
    id: uid('run'),
    workflowId: flow.id,
    contactId: contact.id,
    at: new Date().toISOString(),
    status: simulation.status,
    durationMs: 0,
    steps: simulation.steps.map((step) => ({
      label: step.label || step.id || step.kind,
      kind: step.kind as WorkflowAction['kind'],
      status: step.status,
      detail: step.detail,
    })),
  };
}

export default function Workflows() {
  const { state, dispatch } = useStore();
  const [selectedId, setSelectedId] = useState(state.workflows[0]?.id ?? null);
  const [creating, setCreating] = useState(false);
  const [editingDetails, setEditingDetails] = useState<Workflow | null>(null);
  const [stepDraft, setStepDraft] = useState<{
    workflowId: string;
    step?: WorkflowAction;
    parentId?: string;
    branch?: 'yes' | 'no';
  } | null>(null);
  const [runFor, setRunFor] = useState<Workflow | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [viewingRun, setViewingRun] = useState<any | null>(null);
  const [realRuns, setRealRuns] = useState<any[]>([]);
  const [viewMode, setViewMode] = useState<'graph' | 'tree'>('graph');
  const [showWorkflowLibrary, setShowWorkflowLibrary] = useState(false);
  const [selectorDropdownOpen, setSelectorDropdownOpen] = useState(false);
  const [wfSearchQuery, setWfSearchQuery] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [importFeedback, setImportFeedback] = useState('');
  const [savingWorkflow, setSavingWorkflow] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ success: boolean; message: string } | null>(null);

  useEffect(() => {
    const onDown = (e: globalThis.MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setSelectorDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  useEffect(() => {
    if (!selectedId && state.workflows.length > 0) {
      setSelectedId(state.workflows[0].id);
    }
  }, [selectedId, state.workflows]);

  const fetchRuns = () => {
    api.workflows
      .getRuns()
      .then((data) => {
        if (Array.isArray(data)) setRealRuns(data);
      })
      .catch((err) => console.warn('Could not fetch workflow runs:', err));
  };

  useEffect(() => {
    fetchRuns();

    let ws: WebSocket | null = null;
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.hostname || 'localhost'}:4000/ws`);
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type && msg.type.startsWith('workflow.execution.')) {
            fetchRuns();
          }
        } catch {}
      };
    } catch {}

    return () => ws?.close();
  }, []);

  // Sync workflows from backend database on mount
  useEffect(() => {
    let active = true;
    api.crm.list('workflows').then((res) => {
      if (!active || !res?.data || !Array.isArray(res.data)) return;
      for (const w of res.data) {
        if (!state.workflows.some((sw) => sw.id === w.id)) {
          dispatch({
            type: 'workflow/add',
            workflow: {
              id: w.id,
              name: w.name,
              status: w.status === 'published' ? 'published' : 'draft',
              trigger: w.trigger || { kind: 'tag_added', detail: 'Tag Added' },
              actions: Array.isArray(w.actions) ? w.actions : (Array.isArray(w.nodes) ? w.nodes : []),
              enrolled: w.enrolled || 0,
              completed: w.completed || 0,
            },
          });
        }
      }
    }).catch((err) => console.warn('Could not sync workflows from backend:', err));
    return () => { active = false; };
  }, [dispatch, state.workflows]);

  const handleSaveWorkflow = async () => {
    if (!selected) return;
    setSavingWorkflow(true);
    setSaveFeedback(null);
    try {
      const checkRes = await api.crm.list('workflows');
      const existing = (checkRes?.data || []).find((w: any) => w.id === selected.id);
      if (existing) {
        await api.crm.update('workflows', selected.id, selected);
      } else {
        await api.crm.create('workflows', selected);
      }
      setSaveFeedback({ success: true, message: 'Saved to backend database' });
      setTimeout(() => setSaveFeedback(null), 3000);
    } catch (err: any) {
      setSaveFeedback({ success: false, message: err?.message || 'Save failed' });
    } finally {
      setSavingWorkflow(false);
    }
  };

  const selected = state.workflows.find((w) => w.id === selectedId) ?? null;
  const live = state.workflows.filter((w) => w.status === 'published');
  const enrolled = state.workflows.reduce((s, w) => s + w.enrolled, 0);
  const succeeded = (realRuns.length > 0 ? realRuns : state.workflowRuns).filter((run) => (run.status === 'success' || run.status === 'completed')).length;
  const displayRuns = realRuns.length > 0 ? realRuns : state.workflowRuns;
  const runsFor = selected ? state.workflowRuns.filter((run) => run.workflowId === selected.id) : [];

  const exportSelectedWorkflow = () => {
    if (!selected) return;
    try {
      const bundle = exportWorkflowPackage(selected);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      const filename = selected.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workflow';
      anchor.href = url;
      anchor.download = filename + '.operza-workflow.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setImportFeedback('Exported ' + selected.name + ' as an Operza workflow package.');
    } catch (error) {
      setImportFeedback(error instanceof Error ? error.message : 'Workflow export failed.');
    }
  };

  const importWorkflowFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 1_000_000) throw new Error('Workflow package exceeds the 1 MB size limit.');
      const packageData = JSON.parse(await file.text());
      const imported = importWorkflowPackage(packageData, { idFactory: (prefix) => uid(prefix) }) as Workflow;
      dispatch({ type: 'workflow/add', workflow: imported });
      setSelectedId(imported.id);
      setImportFeedback('Imported ' + imported.name + ' as a draft. Review its steps before publishing.');
    } catch (error) {
      setImportFeedback(error instanceof Error ? error.message : 'Workflow import failed.');
    } finally {
      input.value = '';
    }
  };

  const addStep = (parentId?: string, branch?: 'yes' | 'no') => {
    if (!selected) return;
    setStepDraft({ workflowId: selected.id, parentId, branch });
  };

  const editStep = (step: WorkflowAction, parentId?: string, branch?: 'yes' | 'no') => {
    if (!selected) return;
    setStepDraft({ workflowId: selected.id, step, parentId, branch });
  };

  const renderSteps = (list: WorkflowAction[], parentId?: string, branch?: 'yes' | 'no'): ReactElement[] =>
    list.map((step, index) => {
      const tools = (
        <div className="flow__node-tools">
          <button
            type="button"
            className="icon-btn"
            aria-label={`Move ${step.label} up`}
            disabled={index === 0}
            onClick={() =>
              dispatch({ type: 'workflow/step/move', workflowId: selected!.id, id: step.id, direction: 'up' })
            }
          >
            <Icon name="chevron-up" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Move ${step.label} down`}
            disabled={index === list.length - 1}
            onClick={() =>
              dispatch({ type: 'workflow/step/move', workflowId: selected!.id, id: step.id, direction: 'down' })
            }
          >
            <Icon name="chevron-down" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Edit ${step.label}`}
            onClick={() => editStep(step, parentId, branch)}
          >
            <Icon name="edit" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Remove ${step.label}`}
            onClick={() =>
              dispatch({ type: 'workflow/step/delete', workflowId: selected!.id, id: step.id })
            }
          >
            <Icon name="trash" size={13} />
          </button>
        </div>
      );

      const node = (current: WorkflowAction) => (
        <>
          <span className="flow__node-icon">
            <Icon name={ACTION_ICON[current.kind]} size={13} />
          </span>
          <button type="button" className="flow__node-main" onClick={() => editStep(current, parentId, branch)}>
            <span>{current.label}</span>
            <span className="flow__node-meta">{stepMeta(current)}</span>
          </button>
          {tools}
        </>
      );

      if (step.kind === 'condition') {
        return (
          <div className="flow__condition" key={step.id}>
            <div className="flow__node flow__node--edit">{node(step)}</div>
            <div className="flow__branches">
              {(['yes', 'no'] as const).map((side) => {
                const branchSteps = step[side] ?? [];
                return (
                  <div className={`flow__branch flow__branch--${side}`} key={side}>
                    <div className="flow__branch-head">
                      <span className="flow__branch-label">{side === 'yes' ? 'Yes' : 'No'}</span>
                      <span className="cell-sub">{branchSteps.length} step{branchSteps.length === 1 ? '' : 's'}</span>
                    </div>
                    {branchSteps.length === 0 ? (
                      <div className="flow__branch-empty">Nothing runs on this path yet.</div>
                    ) : (
                      renderSteps(branchSteps, step.id, side)
                    )}
                    <button
                      type="button"
                      className="flow__add"
                      onClick={() => addStep(step.id, side)}
                    >
                      <Icon name="plus" size={12} /> Add step
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        );
      }

      return (
        <div className="flow__node flow__node--edit" key={step.id}>
          {node(step)}
        </div>
      );
    });

  return (
    <main className="operza-dashboard atlas-dashboard">
      <input ref={importInputRef} type="file" accept=".json,application/json" hidden onChange={importWorkflowFile} />
      {importFeedback && <div className="atlas-workflow-feedback" role="status">{importFeedback}</div>}
      <header className="atlas-dashboard__header">
        <div className="atlas-dashboard__heading">
          <div className="atlas-dashboard__breadcrumb">Workspace <span>/</span> Visual Automations</div>
          <h1>Durable Workflow Engine</h1>
        </div>
        <div className="atlas-dashboard__toolbar">
          <button className="btn btn--secondary btn--sm" type="button" onClick={() => importInputRef.current?.click()}>
            <Icon name="upload" size={14} /> Import Package
          </button>
          <button className="btn btn--secondary btn--sm" type="button" onClick={exportSelectedWorkflow} disabled={!selected}>
            <Icon name="download" size={14} /> Export JSON
          </button>
          <button className="atlas-quick-action-button" type="button" onClick={() => setCreating(true)}>
            <Icon name="plus" size={13} /> New Workflow
          </button>
        </div>
      </header>

      <section className="atlas-hero">
        <div className="atlas-eyebrow">DURABLE ORCHESTRATION &amp; GOVERNANCE</div>
        <h2>Enterprise Visual Automation Platform</h2>
        <p>Build branchable customer journeys with durable state machines, idempotency keys, action governance, and human-in-the-loop approvals.</p>
      </section>

      <section className="atlas-kpis" aria-label="Workflow metrics">
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Live Workflows</span>
            <span className="atlas-status atlas-status--healthy">Active</span>
          </div>
          <div className="atlas-kpi__value">{`${live.length}/${state.workflows.length}`}</div>
          <div className="atlas-kpi__note">Published automation graphs</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Enrolled Contacts</span>
            <span className="atlas-status atlas-status--healthy">Verified</span>
          </div>
          <div className="atlas-kpi__value">{num(enrolled)}</div>
          <div className="atlas-kpi__note">Unique customer executions</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Execution History</span>
            <span className="atlas-status atlas-status--healthy">Healthy</span>
          </div>
          <div className="atlas-kpi__value">{num(state.workflowRuns.length)}</div>
          <div className="atlas-kpi__note">{succeeded} passed · {state.workflowRuns.length - succeeded} exceptions</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Graph Steps</span>
            <span className="atlas-status atlas-status--healthy">Monitored</span>
          </div>
          <div className="atlas-kpi__value">{String(state.workflows.reduce((s, w) => s + countSteps(w.actions), 0))}</div>
          <div className="atlas-kpi__note">Triggers, conditions &amp; actions</div>
        </article>
      </section>

      {/* ─── N8N-Style Full-Width Canvas Toolbar & Visual Graph ─── */}
      <section style={{ marginTop: 22 }} className="atlas-workflow-workspace">
        {!selected ? (
          <div className="card" style={{ padding: 40, textAlign: 'center' }}>
            <EmptyState
              icon={<Icon name="zap" size={28} />}
              title="No workflow selected"
              text="Select an existing workflow or create a new automation graph to open the visual canvas."
            />
            <div style={{ marginTop: 16 }}>
              <button className="btn btn--primary" onClick={() => setCreating(true)}>
                <Icon name="plus" size={14} /> Create New Workflow
              </button>
            </div>
          </div>
        ) : (
          <div className="card" style={{ padding: 0, overflow: 'visible', border: '1px solid var(--border)' }}>
            {/* Top Command Bar (n8n Workspace Header) */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '12px 18px',
                background: 'var(--surface-2, #0d111a)',
                borderBottom: '1px solid var(--border)',
                borderTopLeftRadius: 12,
                borderTopRightRadius: 12,
              }}
            >
              {/* Left Side: Workflow Switcher Dropdown, Status & Trigger */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                {/* Workflow Selector Popover */}
                <div style={{ position: 'relative' }} ref={dropdownRef}>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontWeight: 700,
                      fontSize: 14,
                      background: 'var(--surface)',
                      borderColor: 'var(--border)',
                    }}
                    onClick={() => setSelectorDropdownOpen((v) => !v)}
                  >
                    <Icon name="zap" size={15} style={{ color: 'var(--accent)' }} />
                    <span>{selected.name}</span>
                    <Icon name="chevron-down" size={13} style={{ opacity: 0.7 }} />
                  </button>

                  {selectorDropdownOpen && (
                    <div
                      className="card"
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 6px)',
                        left: 0,
                        width: 320,
                        zIndex: 100,
                        boxShadow: '0 12px 32px rgba(0,0,0,0.3)',
                        borderRadius: 10,
                        overflow: 'hidden',
                        padding: 0,
                      }}
                    >
                      <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--border)' }}>
                        <input
                          type="text"
                          placeholder="Search workflows..."
                          className="input"
                          style={{ width: '100%', fontSize: 12 }}
                          value={wfSearchQuery}
                          onChange={(e) => setWfSearchQuery(e.target.value)}
                          autoFocus
                        />
                      </div>
                      <div style={{ maxHeight: 280, overflowY: 'auto' }}>
                        {state.workflows
                          .filter((w) => w.name.toLowerCase().includes(wfSearchQuery.toLowerCase()))
                          .map((w) => (
                            <button
                              key={w.id}
                              type="button"
                              className="list-row"
                              style={{
                                width: '100%',
                                textAlign: 'left',
                                padding: '10px 14px',
                                border: 'none',
                                background: w.id === selectedId ? 'var(--accent-soft)' : 'transparent',
                                cursor: 'pointer',
                                borderBottom: '1px solid var(--line)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                              }}
                              onClick={() => {
                                setSelectedId(w.id);
                                setSelectorDropdownOpen(false);
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 13, fontWeight: w.id === selectedId ? 700 : 500 }}>
                                  {w.name}
                                </div>
                                <div className="cell-sub" style={{ fontSize: 11 }}>
                                  {countSteps(w.actions)} steps · {triggerText(w.trigger)}
                                </div>
                              </div>
                              <StatusBadge status={w.status} />
                            </button>
                          ))}
                      </div>
                      <div
                        style={{
                          padding: '8px 10px',
                          background: 'var(--surface-2)',
                          display: 'flex',
                          justifyContent: 'space-between',
                        }}
                      >
                        <button
                          type="button"
                          className="btn btn--subtle btn--sm"
                          style={{ fontSize: 11 }}
                          onClick={() => {
                            setSelectorDropdownOpen(false);
                            setCreating(true);
                          }}
                        >
                          <Icon name="plus" size={12} /> New Workflow
                        </button>
                        <button
                          type="button"
                          className="btn btn--subtle btn--sm"
                          style={{ fontSize: 11 }}
                          onClick={() => {
                            setSelectorDropdownOpen(false);
                            setShowWorkflowLibrary(true);
                          }}
                        >
                          <Icon name="share" size={12} /> All Workflows
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Workflow Status Switch */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Switch
                    on={selected.status === 'published'}
                    label={`Toggle status for ${selected.name}`}
                    onChange={() => dispatch({ type: 'workflow/toggle', id: selected.id })}
                  />
                  <Badge tone={selected.status === 'published' ? 'green' : selected.status === 'paused' ? 'amber' : 'default'} dot>
                    {selected.status === 'published' ? 'Active' : selected.status === 'paused' ? 'Paused' : 'Draft'}
                  </Badge>
                  {(selected.status === 'published' || selected.status === 'paused') && (
                    <button
                      type="button"
                      className="btn btn--xs btn--subtle"
                      onClick={async () => {
                        const nextStatus = selected.status === 'published' ? 'paused' : 'published';
                        try {
                          if (nextStatus === 'paused') await api.workflows.pause(selected.id);
                          else await api.workflows.resume(selected.id);
                        } catch {
                          // fallback to local store update when offline
                        }
                        dispatch({ type: 'workflow/update', id: selected.id, patch: { status: nextStatus } });
                      }}
                    >
                      {selected.status === 'published' ? 'Pause' : 'Resume'}
                    </button>
                  )}
                </div>

                {/* Trigger Chip */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 10px',
                    borderRadius: 6,
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    fontSize: 12,
                    color: 'var(--text-2)',
                  }}
                  title="Trigger event that enrolls contacts into this flow"
                >
                  <Icon name={TRIGGER_ICON[selected.trigger.kind]} size={13} style={{ color: 'var(--accent)' }} />
                  <span>{triggerText(selected.trigger)}</span>
                  <span className="cell-sub" style={{ fontSize: 11 }}>· {runsFor.length} runs</span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ padding: 2, marginLeft: 4 }}
                    title="Edit Trigger Parameters"
                    onClick={() => setEditingDetails(selected)}
                  >
                    <Icon name="edit" size={11} />
                  </button>
                </div>
              </div>

              {/* Right Side: View Mode, Test Run, Add Node, Library & Settings */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {/* View Switcher: Graph vs Tree */}
                <div style={{ display: 'inline-flex', background: 'var(--surface)', borderRadius: 6, padding: 2, border: '1px solid var(--border)' }}>
                  <button
                    type="button"
                    className={`btn btn--xs ${viewMode === 'graph' ? 'btn--primary' : 'btn--subtle'}`}
                    style={{ padding: '5px 10px', fontSize: 11, border: 'none' }}
                    onClick={() => setViewMode('graph')}
                    title="Visual 2D Nodal Canvas (n8n Graph Mode)"
                  >
                    <Icon name="share" size={12} /> Visual Graph
                  </button>
                  <button
                    type="button"
                    className={`btn btn--xs ${viewMode === 'tree' ? 'btn--primary' : 'btn--subtle'}`}
                    style={{ padding: '5px 10px', fontSize: 11, border: 'none' }}
                    onClick={() => setViewMode('tree')}
                    title="Linear Steps Sequence"
                  >
                    <Icon name="sliders" size={12} /> Step List
                  </button>
                </div>

                {/* Test Run Button */}
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  style={{ background: '#059669', borderColor: '#10b981' }}
                  onClick={() => setRunFor(selected)}
                  title="Execute dry run or test dispatch against a contact"
                >
                  <Icon name="play" size={13} /> Test Run
                </button>

                {/* Add Step Button */}
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  onClick={() => addStep()}
                >
                  <Icon name="plus" size={13} /> Add Step
                </button>

                {/* Save Workflow to Backend Button */}
                <button
                  type="button"
                  id="save-workflow-btn"
                  className="btn btn--sm btn--primary"
                  style={{ background: '#4f46e5', borderColor: '#6366f1' }}
                  disabled={savingWorkflow}
                  onClick={handleSaveWorkflow}
                  title="Persist complete workflow and its nodes to backend database"
                >
                  <Icon name="check" size={13} /> {savingWorkflow ? 'Saving...' : 'Save Workflow'}
                </button>

                {saveFeedback && (
                  <span
                    id={saveFeedback.success ? 'workflow-save-success' : 'workflow-save-error'}
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: saveFeedback.success ? '#10b981' : '#ef4444',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4
                    }}
                  >
                    <Icon name={saveFeedback.success ? 'check' : 'alert'} size={12} />
                    {saveFeedback.message}
                  </span>
                )}

                {/* Workflow Library Button */}
                <button
                  type="button"
                  className="btn btn--sm btn--secondary"
                  onClick={() => setShowWorkflowLibrary(true)}
                  title="Open Workflows Library (all workflows, import/export, duplicates)"
                >
                  <Icon name="share" size={13} /> Workflows ({state.workflows.length})
                </button>

                {/* Settings / Edit Details Button */}
                <button
                  type="button"
                  className="icon-btn"
                  title="Workflow Settings & Triggers"
                  onClick={() => setEditingDetails(selected)}
                >
                  <Icon name="edit" size={15} />
                </button>
              </div>
            </div>

            {/* Main Stage: Full-Width Visual Canvas or Linear Tree */}
            {viewMode === 'graph' ? (
              <WorkflowCanvas
                workflow={selected}
                onEditStep={(step) => editStep(step)}
                onAddStep={() => addStep()}
                onEditTrigger={() => setEditingDetails(selected)}
                onExecuteWorkflow={() => setRunFor(selected)}
                height="760px"
              />
            ) : (
              <div className="card__body" style={{ padding: 24 }}>
                <div className="flow">
                  <span className="flow__trigger">
                    <Icon name={TRIGGER_ICON[selected.trigger.kind]} size={13} /> {triggerText(selected.trigger)}
                  </span>
                  {renderSteps(selected.actions)}
                  <button type="button" className="flow__add" onClick={() => addStep()}>
                    <Icon name="plus" size={14} /> Add step
                  </button>
                  <div className="flow__node" style={{ borderStyle: 'dashed', color: 'var(--text-3)' }}>
                    <span className="flow__node-icon" style={{ background: 'var(--surface-3)', color: 'var(--text-3)' }}>
                      <Icon name="check" size={13} />
                    </span>
                    <div>Goal reached — exit workflow</div>
                  </div>
                </div>
                <div className="divider" style={{ margin: '14px 0' }} />
                <div className="row row--between">
                  <span className="hint">Completion rate</span>
                  <strong style={{ fontSize: 13 }}>{pct(selected.completed, selected.enrolled || 1)}</strong>
                </div>
                <div style={{ height: 7, background: 'var(--surface-3)', borderRadius: 99, overflow: 'hidden', marginTop: 7 }}>
                  <div style={{ width: pct(selected.completed, selected.enrolled || 1), height: '100%', background: 'var(--green)' }} />
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <WorkflowOperationsPanel
        workflows={state.workflows}
        selectedWorkflowId={selected?.id}
        fallbackRuns={displayRuns}
        onRefreshParentRuns={fetchRuns}
      />

      {creating && (
        <WorkflowDetails
          onClose={() => setCreating(false)}
          onSave={(name, trigger) => {
            const id = uid('wf');
            const newFlow: Workflow = { id, name, status: 'draft', trigger, actions: [], enrolled: 0, completed: 0 };
            api.crm.create('workflows', newFlow).catch((err) => console.warn('Could not persist new workflow to backend:', err));
            dispatch({
              type: 'workflow/add',
              workflow: newFlow,
            });
            setSelectedId(id);
            setCreating(false);
          }}
        />
      )}

      {editingDetails && (
        <WorkflowDetails
          workflow={editingDetails}
          onClose={() => setEditingDetails(null)}
          onSave={(name, trigger) => {
            dispatch({ type: 'workflow/update', id: editingDetails.id, patch: { name, trigger } });
            setEditingDetails(null);
          }}
        />
      )}

      {stepDraft && (
        <StepModal
          step={stepDraft.step}
          allowCondition={!stepDraft.parentId}
          onClose={() => setStepDraft(null)}
          onSave={(step) => {
            if (stepDraft.step) {
              dispatch({ type: 'workflow/step/update', workflowId: stepDraft.workflowId, id: stepDraft.step.id, patch: step });
            } else {
              dispatch({
                type: 'workflow/step/add',
                workflowId: stepDraft.workflowId,
                step: { ...step, id: uid('wa') },
                parentId: stepDraft.parentId,
                branch: stepDraft.branch,
              });
            }
            setStepDraft(null);
          }}
        />
      )}

            {showTemplates && (
        <TemplateGalleryModal
          onClose={() => setShowTemplates(false)}
          onInstall={(tpl) => {
            const newFlow: Workflow = {
              id: uid('wf'),
              name: tpl.name,
              status: 'draft',
              trigger: tpl.trigger,
              actions: tpl.actions,
              enrolled: 0,
              completed: 0,
            };
            dispatch({ type: 'workflow/add', workflow: newFlow });
            setSelectedId(newFlow.id);
            setShowTemplates(false);
          }}
        />
      )}

      {runFor && (
        <RunPicker
          flow={runFor}
          contacts={state.contacts}
          onClose={() => setRunFor(null)}
          onRun={async (contact) => {
            try {
              const res = await api.workflows.run(runFor.id, { contactId: contact.id });
              if (res.execution) {
                setViewingRun(res.execution);
                fetchRuns();
                setRunFor(null);
                return;
              }
            } catch (err) {
              console.warn('Backend run failed, falling back to local simulation:', err);
            }
            const run = simulateRun(runFor, contact);
            dispatch({ type: 'workflow/run/add', run });
            setRunFor(null);
            setViewingRun(run);
          }}
        />
      )}

      {viewingRun && (
        <RunResult
          run={viewingRun}
          flow={state.workflows.find((w) => w.id === viewingRun.workflowId) || { name: viewingRun.workflowName }}
          contact={state.contacts.find((c) => c.id === viewingRun.contactId) || viewingRun.triggerContext?.contact}
          onClose={() => setViewingRun(null)}
          onApproved={(updatedRun) => {
            fetchRuns();
            setViewingRun((prev: any) => prev ? { ...prev, ...updatedRun } : null);
          }}
        />
      )}

      {showWorkflowLibrary && (
        <Modal
          title={`All Automation Workflows (${state.workflows.length})`}
          onClose={() => setShowWorkflowLibrary(false)}
        >
          <div className="stack" style={{ gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <input
                type="text"
                placeholder="Filter workflows by title..."
                className="input"
                style={{ flex: 1, fontSize: 13 }}
                value={wfSearchQuery}
                onChange={(e) => setWfSearchQuery(e.target.value)}
              />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  setShowWorkflowLibrary(false);
                  setCreating(true);
                }}
              >
                <Icon name="plus" size={13} /> New Workflow
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => {
                  setShowWorkflowLibrary(false);
                  setShowTemplates(true);
                }}
              >
                <Icon name="sparkles" size={13} /> Templates
              </button>
            </div>

            <div style={{ maxHeight: 420, overflowY: 'auto' }} className="stack">
              {state.workflows
                .filter((w) => w.name.toLowerCase().includes(wfSearchQuery.toLowerCase()))
                .map((w) => (
                  <div
                    key={w.id}
                    className="card"
                    style={{
                      padding: '12px 16px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      borderColor: w.id === selectedId ? 'var(--accent)' : undefined,
                      background: w.id === selectedId ? 'var(--accent-soft)' : undefined,
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 700, fontSize: 13.5 }}>{w.name}</span>
                        <StatusBadge status={w.status} />
                      </div>
                      <div className="cell-sub" style={{ fontSize: 11.5, marginTop: 2 }}>
                        Trigger: {triggerText(w.trigger)} · {countSteps(w.actions)} steps · {num(w.enrolled)} enrolled
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Switch
                        on={w.status === 'published'}
                        label={`Toggle ${w.name}`}
                        onChange={() => dispatch({ type: 'workflow/toggle', id: w.id })}
                      />
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        onClick={() => {
                          setSelectedId(w.id);
                          setShowWorkflowLibrary(false);
                        }}
                      >
                        Open in Canvas
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </Modal>
      )}
    </main>
  );
}

function WorkflowDetails({
  workflow,
  onClose,
  onSave,
}: {
  workflow?: Workflow;
  onClose: () => void;
  onSave: (name: string, trigger: WorkflowTrigger) => void;
}) {
  const { state } = useStore();
  const formNames = state.forms.map((form) => form.name);
  const [name, setName] = useState(workflow?.name ?? '');
  const [kind, setKind] = useState<WorkflowTriggerKind>(workflow?.trigger.kind ?? 'form');
  const [formName, setFormName] = useState(
    workflow?.trigger.kind === 'form' ? (workflow.trigger.detail ?? formNames[0] ?? '') : formNames[0] ?? '',
  );
  const [tagName, setTagName] = useState(workflow?.trigger.kind === 'tag' ? (workflow.trigger.detail ?? '') : '');
  const [hookPath, setHookPath] = useState(
    workflow?.trigger.kind === 'webhook' ? (workflow.trigger.detail ?? '') : 'inbound/lead',
  );
  const [every, setEvery] = useState(String(workflow?.trigger.every ?? 1));
  const [unit, setUnit] = useState<NonNullable<WorkflowTrigger['unit']>>(workflow?.trigger.unit ?? 'days');

  const interval = Number(every);
  const detailValid =
    kind === 'form'
      ? formName.trim().length > 0
      : kind === 'tag'
        ? tagName.trim().length > 0
        : kind === 'webhook'
          ? hookPath.trim().replace(/^\/+/, '').length > 0
          : true;
  const scheduleValid = kind !== 'schedule' || (Number.isFinite(interval) && interval >= 1);
  const canSave = name.trim().length > 1 && detailValid && scheduleValid;

  const buildTrigger = (): WorkflowTrigger => {
    if (kind === 'form') return { kind, detail: formName };
    if (kind === 'tag') return { kind, detail: tagName.trim().replace(/^#/, '') };
    if (kind === 'webhook') return { kind, detail: hookPath.trim().replace(/^\/+/, '') };
    if (kind === 'schedule') return { kind, every: Math.max(1, Math.round(interval || 1)), unit };
    return { kind };
  };

  return (
    <Modal
      title={workflow ? 'Workflow details' : 'New workflow'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--primary"
            type="button"
            disabled={!canSave}
            onClick={() => onSave(name.trim(), buildTrigger())}
          >
            {workflow ? 'Save changes' : 'Create workflow'}
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="workflow-name">Name</label>
        <input
          id="workflow-name"
          className="input"
          autoFocus
          placeholder="New client onboarding"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="workflow-trigger-kind">Trigger</label>
        <select
          id="workflow-trigger-kind"
          className="select"
          value={kind}
          onChange={(e) => setKind(e.target.value as WorkflowTriggerKind)}
        >
          {TRIGGER_KINDS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {kind === 'form' && (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="workflow-trigger-form">Form</label>
          <select
            id="workflow-trigger-form"
            className="select"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
          >
            {formNames.length === 0 && <option value="">No forms yet</option>}
            {formNames.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      )}

      {kind === 'tag' && (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="workflow-trigger-tag">Tag</label>
          <input
            id="workflow-trigger-tag"
            className="input"
            placeholder="replied"
            value={tagName}
            onChange={(e) => setTagName(e.target.value)}
          />
        </div>
      )}

      {kind === 'webhook' && (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="workflow-trigger-path">Inbound path</label>
          <input
            id="workflow-trigger-path"
            className="input"
            placeholder="inbound/lead"
            style={{ fontFamily: 'var(--font-mono)' }}
            value={hookPath}
            onChange={(e) => setHookPath(e.target.value)}
          />
          <div className="hint" style={{ marginTop: 6, fontFamily: 'var(--font-mono)' }}>
            https://hooks.agency.test/{hookPath.trim().replace(/^\/+/, '') || 'inbound/lead'}
          </div>
        </div>
      )}

      {kind === 'schedule' && (
        <div className="grid grid--2" style={{ marginTop: 12 }}>
          <div className="field">
            <label htmlFor="workflow-trigger-every">Repeat every</label>
            <input
              id="workflow-trigger-every"
              className="input"
              type="number"
              min="1"
              step="1"
              value={every}
              onChange={(e) => setEvery(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="workflow-trigger-unit">Unit</label>
            <select
              id="workflow-trigger-unit"
              className="select"
              value={unit}
              onChange={(e) => setUnit(e.target.value as NonNullable<WorkflowTrigger['unit']>)}
            >
              <option value="minutes">Minutes</option>
              <option value="hours">Hours</option>
              <option value="days">Days</option>
            </select>
          </div>
        </div>
      )}

      <div className="hint" style={{ marginTop: 12 }}>
        {TRIGGER_HINT[kind]}
        {workflow ? ' Changing the trigger does not affect contacts already enrolled.' : ''}
      </div>
    </Modal>
  );
}

function StepModal({
  step,
  allowCondition,
  onClose,
  onSave,
}: {
  step?: WorkflowAction;
  allowCondition: boolean;
  onClose: () => void;
  onSave: (step: Omit<WorkflowAction, 'id'>) => void;
}) {
  const kinds = allowCondition ? KINDS : KINDS.filter((option) => option.value !== 'condition');
  const [kind, setKind] = useState<WorkflowAction['kind']>(step?.kind ?? 'email');
  const [label, setLabel] = useState(step?.label ?? KINDS[0].defaultLabel);
  const [delay, setDelay] = useState(String(step?.delayHours ?? 24));
  const [method, setMethod] = useState<NonNullable<WorkflowStepConfig['method']>>(step?.config?.method ?? 'POST');
  const [url, setUrl] = useState(step?.config?.url ?? '');
  const [tagName, setTagName] = useState(step?.config?.tag ?? '');
  const [taskTitle, setTaskTitle] = useState(step?.config?.title ?? '');
  const [dueDays, setDueDays] = useState(String(step?.config?.dueInDays ?? 1));
  const [field, setField] = useState<ConditionField>(step?.config?.rule?.field ?? 'status');
  const [operator, setOperator] = useState<ConditionOperator>(step?.config?.rule?.operator ?? 'is');
  const [value, setValue] = useState(step?.config?.rule?.value ?? 'customer');
  const [zapierHookUrl, setZapierHookUrl] = useState(step?.config?.hookUrl ?? '');
  const [hubspotConnectionId, setHubspotConnectionId] = useState(step?.config?.connectionId ?? '');
  const [hubspotAction, setHubspotAction] = useState<'upsert_contact' | 'find_contact'>(step?.config?.action === 'find_contact' ? 'find_contact' : 'upsert_contact');
  const [hubspotEmail, setHubspotEmail] = useState(step?.config?.email ?? '{{contact.email}}');
  const [hubspotFirstName, setHubspotFirstName] = useState(step?.config?.firstName ?? '{{contact.firstName}}');
  const [hubspotLastName, setHubspotLastName] = useState(step?.config?.lastName ?? '{{contact.lastName}}');
  const [hubspotPhone, setHubspotPhone] = useState(step?.config?.phone ?? '{{contact.phone}}');
  const [hubspotCompany, setHubspotCompany] = useState(step?.config?.company ?? '{{contact.company}}');
  const [hubspotConnections, setHubspotConnections] = useState<Array<{ id: string; connectorId: string; status: string; accountLabel: string }>>([]);
  const [hubspotConnectionsLoaded, setHubspotConnectionsLoaded] = useState(false);

  useEffect(() => {
    if (kind !== 'hubspot_contact_sync') return;
    let active = true;
    request<{ connections: Array<{ id: string; connectorId: string; status: string; accountLabel: string }> }>('/api/integrations/v2/connections?connectorId=hubspot')
      .then(result => {
        if (active) setHubspotConnections((result.connections || []).filter(item => item.connectorId === 'hubspot' && item.status === 'active'));
      })
      .catch(() => {
        if (active) setHubspotConnections([]);
      })
      .finally(() => {
        if (active) setHubspotConnectionsLoaded(true);
      });
    return () => { active = false; };
  }, [kind]);
  const [batchSize, setBatchSize] = useState(String(step?.config?.batchSize ?? 2));
  const [itemsPath, setItemsPath] = useState(step?.config?.itemsPath ?? 'leads');
  const [splitPercent, setSplitPercent] = useState(String(step?.config?.splitPercent ?? 50));
  const [filterField, setFilterField] = useState(step?.config?.filterField ?? 'leadScore');
  const [filterOperator, setFilterOperator] = useState(step?.config?.filterOperator ?? 'greater_than');
  const [filterValue, setFilterValue] = useState(step?.config?.filterValue ?? '50');
  const [mathOp, setMathOp] = useState(step?.config?.operation ?? 'add');
  const [mathOperand, setMathOperand] = useState(String(step?.config?.operand ?? 10));

  const hours = Number(delay);
  const trimmedUrl = url.trim();
  const urlValid = trimmedUrl === '' || /^https?:\/\/\S+$/i.test(trimmedUrl);
  const trimmedZapierUrl = zapierHookUrl.trim();
  const zapierUrlValid = trimmedZapierUrl.length > 0 && /^https?:\/\/\S+$/i.test(trimmedZapierUrl);
  const canSave =
    label.trim().length > 1 &&
    (kind !== 'wait' || (Number.isFinite(hours) && hours > 0)) &&
    (kind !== 'webhook' || urlValid) &&
    (kind !== 'tag' || tagName.trim().length > 0) &&
    (kind !== 'task' || taskTitle.trim().length > 0) &&
    (kind !== 'condition' || value.trim().length > 0) &&
    (kind !== 'zapier' || zapierUrlValid) &&
    (kind !== 'hubspot_contact_sync' || (hubspotConnectionId.trim().length > 0 && hubspotEmail.trim().length > 0)) &&
    (kind !== 'data_filter' || filterField.trim().length > 0);

  const changeKind = (next: WorkflowAction['kind']) => {
    const previousDefault = KINDS.find((option) => option.value === kind)?.defaultLabel ?? '';
    setKind(next);
    if (!label.trim() || label === previousDefault) {
      setLabel(KINDS.find((option) => option.value === next)?.defaultLabel ?? '');
    }
    if (next === 'task' && !taskTitle.trim()) setTaskTitle('Create follow-up task');
    if (next === 'tag' && !tagName.trim()) setTagName('nurtured');
  };

  const changeField = (next: ConditionField) => {
    setField(next);
    if (next === 'status' && !STATUS_VALUES.includes(value as Contact['status'])) {
      setValue('customer');
    }
  };

  const buildConfig = (): WorkflowStepConfig | undefined => {
    if (kind === 'webhook') return { method, url: trimmedUrl };
    if (kind === 'tag') return { tag: tagName.trim().replace(/^#/, '') };
    if (kind === 'task') {
      return { title: taskTitle.trim(), dueInDays: Math.max(0, Math.round(Number(dueDays) || 0)) };
    }
    if (kind === 'condition') return { rule: { field, operator, value: value.trim() } };
    if (kind === 'zapier') return { hookUrl: zapierHookUrl.trim() };
    if (kind === 'hubspot_contact_sync') return {
      connectionId: hubspotConnectionId,
      action: hubspotAction,
      email: hubspotEmail.trim(),
      firstName: hubspotFirstName.trim(),
      lastName: hubspotLastName.trim(),
      phone: hubspotPhone.trim(),
      company: hubspotCompany.trim()
    };
    if (kind === 'loop_items') return { batchSize: Math.max(1, Math.round(Number(batchSize) || 2)), itemsPath: itemsPath.trim() || 'leads' };
    if (kind === 'split_test') return { splitPercent: Math.min(99, Math.max(1, Math.round(Number(splitPercent) || 50))) };
    if (kind === 'data_filter') return { filterField: filterField.trim(), filterOperator, filterValue: filterValue.trim() };
    if (kind === 'math') return { operation: mathOp, operand: Number(mathOperand) || 1 };
    return undefined;
  };

  return (
    <Modal
      title={step ? 'Edit step' : 'Add step'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--primary"
            type="button"
            disabled={!canSave}
            onClick={() =>
              onSave({
                kind,
                label: label.trim(),
                delayHours: kind === 'wait' ? Math.round(hours) : undefined,
                config: buildConfig(),
              })
            }
          >
            {step ? 'Save step' : 'Add step'}
          </button>
        </>
      }
    >
      <div className="grid grid--2">
        <div className="field">
          <label htmlFor="step-kind">Step type</label>
          <select
            id="step-kind"
            className="select"
            value={kind}
            onChange={(e) => changeKind(e.target.value as WorkflowAction['kind'])}
          >
            {kinds.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="step-label">Label</label>
          <input
            id="step-label"
            className="input"
            placeholder="What does this step do?"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
      </div>

      {kind === 'wait' && (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="step-delay">Wait before the next step (hours)</label>
          <input
            id="step-delay"
            className="input"
            type="number"
            min="1"
            step="1"
            value={delay}
            onChange={(e) => setDelay(e.target.value)}
          />
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            {[1, 24, 72, 168].map((preset) => (
              <button
                key={preset}
                type="button"
                className={`btn btn--sm${Number(delay) === preset ? ' btn--primary' : ''}`}
                onClick={() => setDelay(String(preset))}
              >
                {delayText(preset)}
              </button>
            ))}
          </div>
        </div>
      )}

      {kind === 'webhook' && (
        <div style={{ marginTop: 12 }}>
          <div className="grid grid--2">
            <div className="field">
              <label htmlFor="step-method">Method</label>
              <select
                id="step-method"
                className="select"
                value={method}
                onChange={(e) => setMethod(e.target.value as NonNullable<WorkflowStepConfig['method']>)}
              >
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
                <option value="GET">GET</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="step-url">Endpoint URL</label>
              <input
                id="step-url"
                className="input"
                placeholder="https://hooks.example.com/lead"
                style={{ fontFamily: 'var(--font-mono)' }}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
          </div>
          {!urlValid ? (
            <div className="callout callout--danger" style={{ marginTop: 10 }}>
              Use an http:// or https:// URL.
            </div>
          ) : trimmedUrl === '' ? (
            <div className="callout callout--warn" style={{ marginTop: 10 }}>
              Runs will fail at this step until an endpoint is set. Nothing is ever sent from the workspace.
            </div>
          ) : null}
        </div>
      )}

      {kind === 'tag' && (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="step-tag">Tag to apply</label>
          <input
            id="step-tag"
            className="input"
            placeholder="nurtured"
            value={tagName}
            onChange={(e) => setTagName(e.target.value)}
          />
        </div>
      )}

      {kind === 'task' && (
        <div className="grid grid--2" style={{ marginTop: 12 }}>
          <div className="field">
            <label htmlFor="step-task-title">Task title</label>
            <input
              id="step-task-title"
              className="input"
              placeholder="Call the lead back"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="step-due">Due in (days)</label>
            <input
              id="step-due"
              className="input"
              type="number"
              min="0"
              step="1"
              value={dueDays}
              onChange={(e) => setDueDays(e.target.value)}
            />
          </div>
        </div>
      )}

      {kind === 'condition' && (
        <div style={{ marginTop: 12 }}>
          <div className="grid grid--3">
            <div className="field">
              <label htmlFor="step-field">Contact field</label>
              <select
                id="step-field"
                className="select"
                value={field}
                onChange={(e) => changeField(e.target.value as ConditionField)}
              >
                {(Object.keys(FIELD_LABELS) as ConditionField[]).map((option) => (
                  <option key={option} value={option}>
                    {FIELD_LABELS[option]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="step-operator">Operator</label>
              <select
                id="step-operator"
                className="select"
                value={operator}
                onChange={(e) => setOperator(e.target.value as ConditionOperator)}
              >
                {(Object.keys(OPERATOR_LABELS) as ConditionOperator[]).map((option) => (
                  <option key={option} value={option}>
                    {OPERATOR_LABELS[option]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="step-value">Value</label>
              {field === 'status' ? (
                <select
                  id="step-value"
                  className="select"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                >
                  {STATUS_VALUES.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="step-value"
                  className="input"
                  placeholder={field === 'tag' ? 'hot-lead' : field === 'company' ? 'Northwind Studio' : 'name@company.com'}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              )}
            </div>
          </div>
          <div className="callout" style={{ marginTop: 10 }}>
            Condition steps open two paths in the flow: steps added under <strong>Yes</strong> run when the rule
            matches, and steps under <strong>No</strong> run otherwise.
          </div>
        </div>
      )}

      {kind === 'hubspot_contact_sync' && (
        <div className="stack" style={{ gap: 10, marginTop: 12 }}>
          <div className="callout">
            This action updates a HubSpot contact record. Each live execution uses an active, tenant-owned connection and is subject to human approval. It does not send email or SMS.
          </div>
          <div className="field">
            <label htmlFor="step-hubspot-connection">Active HubSpot connection</label>
            <select
              id="step-hubspot-connection"
              className="select"
              value={hubspotConnectionId}
              onChange={event => setHubspotConnectionId(event.target.value)}
            >
              <option value="">Choose a verified connection…</option>
              {hubspotConnections.map(connection => (
                <option key={connection.id} value={connection.id}>{connection.accountLabel || 'HubSpot CRM'} · {connection.id.slice(0, 8)}</option>
              ))}
            </select>
            {hubspotConnectionsLoaded && hubspotConnections.length === 0 && (
              <div className="hint">No active HubSpot connection is available. Connect and verify HubSpot in the Integrations Hub first.</div>
            )}
            <div className="hint"><a href="/integrations">Open Integrations Hub</a>. Only verified connections are listed; credentials and vault references are never placed in workflow settings.</div>
          </div>
          <div className="field">
            <label htmlFor="step-hubspot-action">CRM operation</label>
            <select id="step-hubspot-action" className="select" value={hubspotAction} onChange={event => setHubspotAction(event.target.value as 'upsert_contact' | 'find_contact')}>
              <option value="upsert_contact">Create or update contact</option>
              <option value="find_contact">Find contact by email</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="step-hubspot-email">Contact email mapping</label>
            <input id="step-hubspot-email" className="input" value={hubspotEmail} onChange={event => setHubspotEmail(event.target.value)} placeholder="{{contact.email}}" />
            <div className="hint">Supports workflow template expressions such as {'{{contact.email}}'}.</div>
          </div>
          {hubspotAction === 'upsert_contact' && (
            <div className="grid grid--2">
              <div className="field">
                <label htmlFor="step-hubspot-first">First name mapping</label>
                <input id="step-hubspot-first" className="input" value={hubspotFirstName} onChange={event => setHubspotFirstName(event.target.value)} placeholder="{{contact.firstName}}" />
              </div>
              <div className="field">
                <label htmlFor="step-hubspot-last">Last name mapping</label>
                <input id="step-hubspot-last" className="input" value={hubspotLastName} onChange={event => setHubspotLastName(event.target.value)} placeholder="{{contact.lastName}}" />
              </div>
              <div className="field">
                <label htmlFor="step-hubspot-phone">Phone mapping</label>
                <input id="step-hubspot-phone" className="input" value={hubspotPhone} onChange={event => setHubspotPhone(event.target.value)} placeholder="{{contact.phone}}" />
              </div>
              <div className="field">
                <label htmlFor="step-hubspot-company">Company mapping</label>
                <input id="step-hubspot-company" className="input" value={hubspotCompany} onChange={event => setHubspotCompany(event.target.value)} placeholder="{{contact.company}}" />
              </div>
            </div>
          )}
        </div>
      )}

      {kind === 'zapier' && (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="step-zapier-url">Zapier Catch Hook URL</label>
          <input
            id="step-zapier-url"
            className="input"
            placeholder="https://hooks.zapier.com/hooks/catch/12345/abcde/"
            style={{ fontFamily: 'var(--font-mono)' }}
            value={zapierHookUrl}
            onChange={(e) => setZapierHookUrl(e.target.value)}
          />
          <div className="hint" style={{ marginTop: 4 }}>
            Dispatches HMAC SHA-256 signed JSON payload to your Zapier trigger webhook.
          </div>
        </div>
      )}

      {kind === 'loop_items' && (
        <div className="grid grid--2" style={{ marginTop: 12 }}>
          <div className="field">
            <label htmlFor="step-loop-items">Array variable / path</label>
            <input
              id="step-loop-items"
              className="input"
              placeholder="leads"
              value={itemsPath}
              onChange={(e) => setItemsPath(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="step-loop-batch">Batch size per iteration</label>
            <input
              id="step-loop-batch"
              className="input"
              type="number"
              min="1"
              max="50"
              value={batchSize}
              onChange={(e) => setBatchSize(e.target.value)}
            />
          </div>
        </div>
      )}

      {kind === 'data_filter' && (
        <div className="grid grid--3" style={{ marginTop: 12 }}>
          <div className="field">
            <label htmlFor="step-filter-field">Field to filter</label>
            <input
              id="step-filter-field"
              className="input"
              placeholder="leadScore"
              value={filterField}
              onChange={(e) => setFilterField(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="step-filter-op">Operator</label>
            <select
              id="step-filter-op"
              className="select"
              value={filterOperator}
              onChange={(e) => setFilterOperator(e.target.value)}
            >
              <option value="greater_than">Greater than (&gt;)</option>
              <option value="less_than">Less than (&lt;)</option>
              <option value="equals">Equals (==)</option>
              <option value="contains">Contains</option>
              <option value="exists">Exists / Is not empty</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="step-filter-val">Threshold value</label>
            <input
              id="step-filter-val"
              className="input"
              placeholder="50"
              value={filterValue}
              onChange={(e) => setFilterValue(e.target.value)}
            />
          </div>
        </div>
      )}

      {kind === 'split_test' && (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="step-split-percent">Path A traffic share (%)</label>
          <div className="row" style={{ gap: 10 }}>
            <input
              id="step-split-percent"
              className="input"
              type="number"
              min="1"
              max="99"
              value={splitPercent}
              onChange={(e) => setSplitPercent(e.target.value)}
              style={{ width: 100 }}
            />
            <span style={{ fontSize: 13, color: 'var(--text-3)', alignSelf: 'center' }}>
              Path A: {splitPercent}% · Path B: {100 - Number(splitPercent || 50)}%
            </span>
          </div>
        </div>
      )}

      {kind === 'math' && (
        <div className="grid grid--2" style={{ marginTop: 12 }}>
          <div className="field">
            <label htmlFor="step-math-op">Operation</label>
            <select
              id="step-math-op"
              className="select"
              value={mathOp}
              onChange={(e) => setMathOp(e.target.value)}
            >
              <option value="add">Add (+)</option>
              <option value="subtract">Subtract (-)</option>
              <option value="multiply">Multiply (×)</option>
              <option value="divide">Divide (/)</option>
              <option value="round">Round to nearest</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="step-math-operand">Operand value</label>
            <input
              id="step-math-operand"
              className="input"
              type="number"
              value={mathOperand}
              onChange={(e) => setMathOperand(e.target.value)}
            />
          </div>
        </div>
      )}

      <div className="hint" style={{ marginTop: 12 }}>
        {kind === 'wait'
          ? 'Waits pause the contact between the steps above and below. Hours convert into days automatically in the flow.'
          : kind === 'condition'
            ? 'Branches are one level deep â€” a branch cannot contain another condition.'
            : 'Steps run in order. Use the arrows in the flow to move this step, or the pencil to come back and edit it.'}
      </div>
    </Modal>
  );
}

function RunPicker({
  flow,
  contacts,
  onClose,
  onRun,
}: {
  flow: Workflow;
  contacts: Contact[];
  onClose: () => void;
  onRun: (contact: Contact) => void;
}) {
  const [contactId, setContactId] = useState(contacts[0]?.id ?? '');
  const contact = contacts.find((c) => c.id === contactId) ?? null;

  return (
    <Modal
      title={`Run ${flow.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--primary"
            type="button"
            disabled={!contact}
            onClick={() => contact && onRun(contact)}
          >
            <Icon name="play" size={13} /> Run workflow
          </button>
        </>
      }
    >
      <div className="callout" style={{ marginBottom: 12 }}>
        This is a simulated test run. Waits finish instantly, conditions are evaluated against the chosen contact, and
        no messages or webhook requests leave the workspace.
      </div>
      <div className="field">
        <label htmlFor="run-contact">Run as contact</label>
        <select
          id="run-contact"
          className="select"
          value={contactId}
          onChange={(e) => setContactId(e.target.value)}
        >
          {contacts.map((option) => (
            <option key={option.id} value={option.id}>
              {option.firstName} {option.lastName} Â· {option.status}
            </option>
          ))}
        </select>
        <div className="hint" style={{ marginTop: 6 }}>
          Trigger: {triggerText(flow.trigger)} Â· {countSteps(flow.actions)} steps
        </div>
      </div>
      {contact && (
        <div className="hint" style={{ marginTop: 10 }}>
          Tags: {contact.tags.length ? contact.tags.join(', ') : 'none'} Â· Company: {contact.company || 'â€”'}
        </div>
      )}
    </Modal>
  );
}

function RunResult({
  run,
  flow,
  contact,
  onClose,
  onApproved,
}: {
  run: any;
  flow?: any;
  contact?: any;
  onClose: () => void;
  onApproved?: (updatedRun: any) => void;
}) {
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const steps = run.steps || [];
  const done = steps.filter((step: any) => ['done', 'completed', 'simulated'].includes(step.status)).length;
  const simulated = steps.filter((step: any) => step.status === 'simulated').length;
  const hasSimulatedSteps = simulated > 0 || run.status === 'simulated' || run.mode === 'dry_run';
  const isCompleted = run.status === 'success' || run.status === 'completed' || run.status === 'simulated';
  const isApprovalNeeded = run.status === 'waiting_approval';

  const handleDecision = async (decision: 'approved' | 'rejected') => {
    if (!run.id || !run.pendingApprovalId) return;
    if (decision === 'approved') setApproving(true);
    else setRejecting(true);
    try {
      const response = await api.workflows.decideApproval(run.id, run.pendingApprovalId, decision);
      if (!response?.run) throw new Error('The server did not return the updated execution.');
      onApproved?.(response.run);
    } catch (err: any) {
      alert(err.message || (decision === 'approved' ? 'Approval failed' : 'Rejection failed'));
    } finally {
      setApproving(false);
      setRejecting(false);
    }
  };

  const getStepIcon = (kind?: string) => {
    if (!kind) return 'play';
    if (kind === 'ai_agent') return 'bot';
    if (kind === 'update_contact' || kind === 'tag') return 'tag';
    if (kind === 'task') return 'task';
    if (kind === 'condition') return 'condition';
    if (kind === 'email') return 'mail';
    if (kind === 'sms') return 'message';
    if (kind === 'webhook') return 'webhook';
    return (ACTION_ICON as any)[kind] || 'play';
  };

  return (
    <Modal
      title={isCompleted ? (hasSimulatedSteps || run.status === 'simulated' ? 'Workflow Simulation Completed' : 'Workflow Execution Completed') : isApprovalNeeded ? 'Awaiting Operator Approval' : 'Workflow Execution Status'}
      onClose={onClose}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
          {isApprovalNeeded && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn btn--secondary"
                onClick={() => handleDecision('rejected')}
                disabled={approving || rejecting}
              >
                {rejecting ? 'Rejecting…' : 'Reject action'}
              </button>
              <button
                className="btn btn--primary"
                onClick={() => handleDecision('approved')}
                disabled={approving || rejecting}
              >
                {approving ? 'Approving…' : '✓ Approve & Resume'}
              </button>
            </div>
          )}
          <button className="btn btn--secondary" onClick={onClose} style={{ marginLeft: 'auto' }}>
            Close
          </button>
        </div>
      }
    >
      <div className="row row--between">
        <div>
          <div className="cell-sub">Workflow</div>
          <strong style={{ fontSize: 13.5 }}>{run.workflowName || flow?.name || 'Workflow'}</strong>
        </div>
        <Badge tone={isCompleted && !hasSimulatedSteps ? 'green' : isCompleted ? 'default' : isApprovalNeeded ? 'amber' : 'red'} dot>
          {isCompleted ? (hasSimulatedSteps || run.status === 'simulated' ? 'Simulation only' : 'Completed') : isApprovalNeeded ? 'Needs Approval' : run.status}
        </Badge>
      </div>

      {isApprovalNeeded && (
        <div style={{ marginTop: 12, padding: '12px 16px', background: '#fffbeb', border: '1px solid #fef3c7', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 20 }}>⚠️</span>
          <div style={{ flex: 1 }}>
            <strong style={{ color: '#b45309', fontSize: 13, display: 'block' }}>
              Review: {run.pendingApproval?.nodeLabel || run.pendingApproval?.nodeType || 'Workflow action'}
            </strong>
            <span style={{ color: '#92400e', fontSize: 12 }}>
              This approval applies only to the paused action. Later actions must pass their own policy checks.
              {run.pendingApproval?.expiresAt ? ` Request expires ${new Date(run.pendingApproval.expiresAt).toLocaleString()}.` : ''}
            </span>
          </div>
        </div>
      )}

      <div className="row" style={{ gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
        <div>
          <div className="cell-sub">Contact / Target</div>
          <strong style={{ fontSize: 13 }}>
            {contact ? (contact.firstName ? `${contact.firstName} ${contact.lastName}` : contact.name) : 'Automated Inbound'}
          </strong>
        </div>
        <div>
          <div className="cell-sub">Steps Processed</div>
          <strong style={{ fontSize: 13 }}>{done}/{steps.length}</strong>
          {hasSimulatedSteps && <div className="cell-sub">{simulated} simulated · no external send</div>}
        </div>
        <div>
          <div className="cell-sub">Duration</div>
          <strong style={{ fontSize: 13 }}>
            {run.mode === 'dry_run' || run.status === 'simulated' ? 'Not measured' : run.durationMs ? `${(run.durationMs / 1000).toFixed(2)}s` : 'Instant'}
          </strong>
        </div>
        {run.outboxJobId && (
          <div>
            <div className="cell-sub">Durable Outbox Job</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
              <code style={{ fontSize: 11, padding: '2px 5px', background: 'var(--surface-3)', borderRadius: 4 }}>{run.outboxJobId}</code>
              <Badge tone={run.outboxStatus === 'delivered' ? 'green' : run.outboxStatus === 'dead_letter' ? 'red' : 'blue'}>
                {run.outboxStatus || 'delivered'}
              </Badge>
            </div>
          </div>
        )}
      </div>

      <div className="divider" style={{ margin: '14px 0' }} />

      <div className="stack" style={{ gap: 8 }}>
        {steps.map((step: any, index: number) => {
          const isStepDone = step.status === 'done' || step.status === 'completed';
          const isStepApproval = step.status === 'waiting_approval';
          const isStepSimulated = step.status === 'simulated';
          const isStepFailed = step.status === 'failed';

          return (
            <div
              className="list-row"
              key={`${run.id}-${index}`}
              style={{
                border: '1px solid var(--line)',
                borderRadius: 9,
                background: 'var(--surface-2)',
                flexDirection: 'column',
                alignItems: 'stretch',
                padding: '10px 12px',
                gap: 6
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  className="avatar avatar--sm avatar--square"
                  style={{
                    background: isStepFailed ? 'var(--red-soft)' : isStepApproval ? '#fef3c7' : isStepDone ? 'var(--green-soft)' : 'var(--surface-3)',
                    color: isStepFailed ? 'var(--red)' : isStepApproval ? '#b45309' : isStepDone ? 'var(--green)' : 'var(--text-3)',
                  }}
                >
                  <Icon name={getStepIcon(step.nodeType || step.kind)} size={13} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{step.nodeName || step.label || step.nodeId}</div>
                  <div className="cell-sub">{step.detail || step.nodeType || step.kind}</div>
                </div>
                <Badge tone={isStepFailed ? 'red' : isStepApproval ? 'amber' : isStepDone ? 'green' : 'default'}>
                  {isStepSimulated ? 'Simulated' : step.status}
                </Badge>
              </div>

              {step.result && (
                <div style={{ marginTop: 4, padding: '6px 10px', background: 'var(--surface)', borderRadius: 6, fontSize: 12, border: '1px solid var(--border)' }}>
                  <span style={{ color: 'var(--text-3)', fontWeight: 600, marginRight: 6 }}>Output:</span>
                  <span style={{ color: 'var(--text-1)' }}>
                    {typeof step.result === 'string' ? step.result : JSON.stringify(step.result)}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}


interface TemplateDef {
  name: string;
  category: string;
  description: string;
  trigger: WorkflowTrigger;
  actions: WorkflowAction[];
}

function TemplateGalleryModal({
  onClose,
  onInstall,
}: {
  onClose: () => void;
  onInstall: (t: TemplateDef) => void;
}) {
  const templates: TemplateDef[] = [
    {
      name: 'Instant Lead Capture & SMS Dispatch',
      category: 'Lead Capture & Nurture',
      description: 'Ingests new website form submissions, tags the contact, sends a welcome SMS, and creates a follow-up task.',
      trigger: { kind: 'form', detail: 'Inbound Contact Form' },
      actions: [
        { id: uid('act'), kind: 'tag', label: 'Tag hot-inbound', config: { tag: 'hot-inbound' } },
        { id: uid('act'), kind: 'sms', label: 'Send Welcome SMS', config: {} },
        { id: uid('act'), kind: 'task', label: 'Create sales follow-up task', config: { title: 'Call new lead' } },
      ],
    },
    {
      name: 'Opportunity Won - Customer Onboarding & Review',
      category: 'Sales Pipeline Automation',
      description: 'Fires when a payment or deal is won. Delivers an onboarding email, waits 24 hours, and creates a client check-in task.',
      trigger: { kind: 'payment', detail: 'Deal Closed / Paid' },
      actions: [
        { id: uid('act'), kind: 'email', label: 'Send Welcome Email', config: {} },
        { id: uid('act'), kind: 'wait', label: 'Wait 24 hours', delayHours: 24 },
        { id: uid('act'), kind: 'task', label: 'Check in on onboarding', config: { title: 'Onboarding check-in call' } },
      ],
    },
    {
      name: 'Inbound Webhook Lead Triage',
      category: 'Omnichannel & Integrations',
      description: 'Receives an inbound lead, applies a workspace tag, and creates a review task. No external message is sent.',
      trigger: { kind: 'webhook', detail: 'External Inbound Lead' },
      actions: [
        { id: uid('act'), kind: 'tag', label: 'Tag webhook-lead', config: { tag: 'webhook-lead' } },
        { id: uid('act'), kind: 'task', label: 'Create notification review task', config: { title: 'Review inbound lead notification' } },
        { id: uid('act'), kind: 'task', label: 'Review incoming webhook lead', config: { title: 'Qualify lead from external webhook' } },
      ],
    },
    {
      name: 'Webhook Lead Validation & Triage',
      category: 'Webhooks & APIs',
      description: 'Routes incoming lead data through a field check, then tags valid leads and creates a follow-up task. Invalid leads go to a review task.',
      trigger: { kind: 'webhook', detail: 'Incoming Lead Intake' },
      actions: [
        {
          id: uid('act'), kind: 'condition', label: 'Check for an email address',
          config: { rule: { field: 'email', operator: 'contains', value: '@' } },
          yes: [
            { id: uid('act'), kind: 'tag', label: 'Mark intake as validated', config: { tag: 'intake-validated' } },
            { id: uid('act'), kind: 'task', label: 'Create sales follow-up', config: { title: 'Follow up with validated lead', dueInDays: 1 } }
          ],
          no: [
            { id: uid('act'), kind: 'task', label: 'Review incomplete lead', config: { title: 'Review lead missing a valid email', dueInDays: 1 } }
          ]
        }
      ]
    },
  ];

  return (
    <Modal title="Pre-built Automation Templates" onClose={onClose} wide>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ color: 'var(--text-3)', fontSize: 13, margin: 0 }}>
          Install a template as a draft, review every action, then publish it when your workspace is ready.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
          {templates.map((tpl) => (
            <div
              key={tpl.name}
              className="card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                padding: 16,
                borderRadius: 10,
                border: '1px solid var(--border)',
                background: 'var(--surface-2)',
              }}
            >
              <div>
                <span className="badge badge--primary" style={{ fontSize: 10.5, marginBottom: 8, display: 'inline-block' }}>
                  {tpl.category}
                </span>
                <h4 style={{ margin: '0 0 6px 0', fontSize: 14, color: 'var(--text-1)' }}>{tpl.name}</h4>
                <p style={{ fontSize: 12, color: 'var(--text-3)', lineHeight: 1.4, margin: 0 }}>{tpl.description}</p>
                <div style={{ fontSize: 11.5, color: 'var(--text-2)', marginTop: 10 }}>
                  <strong>{tpl.actions.length}</strong> automated steps
                </div>
              </div>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                style={{ marginTop: 14, width: '100%' }}
                onClick={() => onInstall(tpl)}
              >
                <Icon name="plus" size={13} /> Install Template
              </button>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}


