import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { Avatar, Badge, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { useAuth } from '../lib/AuthContext';
import {
  useContacts,
  useOpportunities,
  useOpportunityMutations,
  usePipelines,
} from '../hooks/useWorkspaceData';
import { currency, num } from '../lib/format';
import { api } from '../lib/api';
import { ContactPreviewModal } from '../components/ContactPreviewModal';
import type { Contact } from '../lib/types';

const DEFAULT_STAGES = [
  { id: 'new_lead', name: 'New Lead', color: '#64748b', probability: null, transitionRules: { requiredFields: [], checklist: [] } },
  { id: 'contacted', name: 'Contacted', color: '#3b82f6', probability: null, transitionRules: { requiredFields: [], checklist: [] } },
  { id: 'qualified', name: 'Qualified', color: '#8b5cf6', probability: null, transitionRules: { requiredFields: [], checklist: [] } },
  { id: 'proposal_sent', name: 'Proposal Sent', color: '#f59e0b', probability: null, transitionRules: { requiredFields: [], checklist: [] } },
  { id: 'won', name: 'Won', color: '#10b981', probability: null, transitionRules: { requiredFields: [], checklist: [] } },
  { id: 'lost', name: 'Lost', color: '#ef4444', probability: null, transitionRules: { requiredFields: [], checklist: [] } },
];

export default function Opportunities() {
  const oppsQuery = useOpportunities();
  const pipelinesQuery = usePipelines();
  const contactsQuery = useContacts();
  const mutations = useOpportunityMutations();
  const location = useLocation();
  const navigate = useNavigate();

  const rawPipelines = pipelinesQuery.data?.data ?? pipelinesQuery.data?.pipelines ?? [];
  const pipelines = useMemo(() => {
    if (rawPipelines.length > 0) {
      return rawPipelines.map((p: any) => ({
        id: p.id,
        name: p.name || 'Lead Pipeline',
        status: p.status || 'active',
        stages: Array.isArray(p.stages) && p.stages.length > 0
          ? p.stages.map((s: any, i: number) =>
              typeof s === 'string'
                ? { id: s, name: s, color: DEFAULT_STAGES[i % DEFAULT_STAGES.length].color, probability: null, transitionRules: { requiredFields: [], checklist: [] } }
                : {
                    ...s,
                    id: s.id || s.name,
                    name: s.name,
                    color: s.color || DEFAULT_STAGES[i % DEFAULT_STAGES.length].color,
                    probability: s.probability == null || !Number.isFinite(Number(s.probability)) ? null : Math.max(0, Math.min(100, Number(s.probability))),
                    transitionRules: s.transitionRules || { requiredFields: [], checklist: [] },
                  },
            )
          : DEFAULT_STAGES,
      }));
    }
    return [{ id: 'default', name: 'Lead Pipeline', stages: DEFAULT_STAGES }];
  }, [rawPipelines]);

  const [pipelineId, setPipelineId] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [previewContact, setPreviewContact] = useState<Contact | null>(null);
  const [editingBlueprint, setEditingBlueprint] = useState(false);
  const [transitionPrompt, setTransitionPrompt] = useState<any | null>(null);
  const [boardError, setBoardError] = useState('');
  const [savingTransition, setSavingTransition] = useState(false);
  const [savingBlueprint, setSavingBlueprint] = useState(false);

  const pipeline = pipelines.find((p: any) => p.id === pipelineId) ?? pipelines[0];
  const allOpportunities = oppsQuery.data?.data ?? [];
  const contacts = contactsQuery.data?.data ?? [];

  useEffect(() => {
    const routeState = location.state as { openAddOpportunity?: boolean } | null;
    if (!routeState?.openAddOpportunity || !pipeline?.stages?.[0]?.id) return;
    setAdding(pipeline.stages[0].id);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate, pipeline]);

  const deals = useMemo(
    () =>
      allOpportunities
        .filter((o: any) => !o.pipelineId || o.pipelineId === pipeline?.id || pipeline?.id === 'default')
        .map((o: any) => ({
          ...o,
          value: Number(o.value ?? o.monetaryValue ?? 0),
          status: o.status || 'open',
          owner: o.owner || 'Operator',
          stageId:
            o.stageId ||
            pipeline.stages.find((s: any) => s.name.toLowerCase() === String(o.stage || '').toLowerCase())?.id ||
            pipeline.stages[0]?.id,
        })),
    [allOpportunities, pipeline],
  );

  const openDeals = deals.filter((d: any) => d.status === 'open');
  const won = deals.filter((d: any) => d.status === 'won');
  const totalOpen = openDeals.reduce((s: number, d: any) => s + d.value, 0);
  const totalWon = won.reduce((s: number, d: any) => s + d.value, 0);
  const avgDeal = openDeals.length ? totalOpen / openDeals.length : 0;
  const hasUnconfiguredProbability = pipeline.id === 'default' || openDeals.some((deal: any) => {
    const stage = pipeline.stages.find((item: any) => item.id === deal.stageId);
    return stage?.probability == null || !Number.isFinite(Number(stage.probability));
  });
  const weightedForecast = hasUnconfiguredProbability ? null : openDeals.reduce((sum: number, deal: any) => {
    const stage = pipeline.stages.find((item: any) => item.id === deal.stageId);
    const probability = Math.max(0, Math.min(100, Number(stage.probability)));
    return sum + (deal.value * probability / 100);
  }, 0);

  const contactOf = (id: string) => contacts.find((c: any) => c.id === id);

  const drop = async (stageId: string) => {
    if (dragId) {
      const stageName = pipeline.stages.find((s: any) => s.id === stageId)?.name || stageId;
      const deal = deals.find((item: any) => item.id === dragId);
      try {
        setBoardError('');
        await api.crm.update('opportunities', dragId, { stage: stageName, stageId });
        await oppsQuery.refetch();
      } catch (err: any) {
        const details = err?.details?.details;
        if (err?.code === 'PIPELINE_STAGE_REQUIREMENTS_NOT_MET' && deal) {
          setTransitionPrompt({
            deal,
            stageId,
            stageName,
            missingFields: details?.missingFields || [],
            missingChecklist: details?.missingChecklist || [],
            requiredFields: details?.requiredFields || [],
          });
        } else {
          setBoardError(err?.message || 'The stage change could not be saved.');
        }
      }
    }
    setDragId(null);
    setOverStage(null);
  };

  const saveTransition = async (patch: Record<string, any>) => {
    if (!transitionPrompt?.deal?.id) return;
    setSavingTransition(true);
    setBoardError('');
    try {
      await api.crm.update('opportunities', transitionPrompt.deal.id, {
        ...patch,
        stage: transitionPrompt.stageName,
        stageId: transitionPrompt.stageId,
      });
      await oppsQuery.refetch();
      setTransitionPrompt(null);
    } catch (err: any) {
      setBoardError(err?.message || 'The opportunity could not be updated.');
      throw err;
    } finally {
      setSavingTransition(false);
    }
  };

  const saveBlueprint = async (stageId: string, probability: number, requiredFields: string[], checklist: any[]) => {
    setSavingBlueprint(true);
    setBoardError('');
    try {
      const nextStages = pipeline.stages.map((stage: any) => stage.id === stageId
        ? { ...stage, probability, transitionRules: { requiredFields, checklist } }
        : stage);
      await api.crm.update('pipelines', pipeline.id, { stages: nextStages });
      await pipelinesQuery.refetch();
      setEditingBlueprint(false);
    } catch (err: any) {
      setBoardError(err?.message || 'Pipeline Blueprint could not be saved.');
      throw err;
    } finally {
      setSavingBlueprint(false);
    }
  };

  if (oppsQuery.isLoading || pipelinesQuery.isLoading) {
    return (
      <main className="operza-dashboard atlas-dashboard">
        <LoadingState message="Loading pipeline opportunities..." />
      </main>
    );
  }

  if (oppsQuery.isError) {
    return (
      <main className="operza-dashboard atlas-dashboard">
        <ErrorState
          title="Failed to load opportunities"
          message={(oppsQuery.error as Error)?.message}
          onRetry={() => oppsQuery.refetch()}
        />
      </main>
    );
  }

  return (
    <main className="operza-dashboard atlas-dashboard">
      <header className="atlas-dashboard__header">
        <div className="atlas-dashboard__heading">
          <div className="atlas-dashboard__breadcrumb">Workspace <span>/</span> Sales Pipeline</div>
          <h1>Opportunities</h1>
        </div>
        <div className="atlas-dashboard__toolbar">
          <select
            className="select"
            style={{ width: 190, background: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--text)' }}
            value={pipeline.id}
            onChange={(e) => setPipelineId(e.target.value)}
          >
            {pipelines.map((p: any) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button className="btn" onClick={() => setEditingBlueprint(true)} disabled={pipeline.id === 'default'}>
            <Icon name="settings" size={13} /> Blueprint rules
          </button>
          <button className="atlas-quick-action-button" onClick={() => setAdding(pipeline.stages[0].id)}>
            <Icon name="plus" size={13} /> Add Opportunity
          </button>
        </div>
      </header>

      <section className="atlas-hero">
        <div className="atlas-eyebrow">DEAL VELOCITY &amp; PIPELINE VALUE</div>
        <h2>Sales Pipeline Management</h2>
        <p>Track deal progression, forecast weighted revenue, and manage conversion stages across your active pipeline.</p>
      </section>

      <section className="atlas-kpis" aria-label="Pipeline metrics">
        <article className="operza-kpi atlas-kpi">
          <div className="operza-kpi__header">
            <span className="operza-kpi__icon"><Icon name="kanban" size={15} /></span>
            <span className="operza-kpi__trend">Pipeline</span>
          </div>
          <div className="atlas-kpi__label">Open Pipeline</div>
          <div className="atlas-kpi__value tabular">{currency(totalOpen)}</div>
          <div className="atlas-kpi__note">{openDeals.length} active deals</div>
        </article>

        <article className="operza-kpi atlas-kpi">
          <div className="operza-kpi__header">
            <span className="operza-kpi__icon"><Icon name="chart" size={15} /></span>
            <span className="operza-kpi__trend">Weighted</span>
          </div>
          <div className="atlas-kpi__label">Weighted Forecast</div>
          <div className="atlas-kpi__value tabular">{weightedForecast === null ? 'Not configured' : currency(weightedForecast)}</div>
          <div className="atlas-kpi__note">{weightedForecast === null ? 'Save a pipeline and configure stage probabilities' : 'Open deal value × stage probability'}</div>
        </article>

        <article className="operza-kpi atlas-kpi">
          <div className="operza-kpi__header">
            <span className="operza-kpi__icon"><Icon name="check-circle" size={15} /></span>
            <span className="operza-kpi__trend">Won</span>
          </div>
          <div className="atlas-kpi__label">Closed Won</div>
          <div className="atlas-kpi__value tabular">{currency(totalWon)}</div>
          <div className="atlas-kpi__note">{won.length} deals closed</div>
        </article>

        <article className="operza-kpi atlas-kpi">
          <div className="operza-kpi__header">
            <span className="operza-kpi__icon"><Icon name="target" size={15} /></span>
            <span className="operza-kpi__trend">Avg</span>
          </div>
          <div className="atlas-kpi__label">Average Deal</div>
          <div className="atlas-kpi__value tabular">{currency(avgDeal)}</div>
          <div className="atlas-kpi__note">Per open opportunity</div>
        </article>

        <article className="operza-kpi atlas-kpi">
          <div className="operza-kpi__header">
            <span className="operza-kpi__icon"><Icon name="chart" size={15} /></span>
            <span className="operza-kpi__trend">Win Rate</span>
          </div>
          <div className="atlas-kpi__label">Win Rate</div>
          <div className="atlas-kpi__value tabular">{deals.length ? Math.round((won.length / deals.length) * 100) : 0}%</div>
          <div className="atlas-kpi__note">{deals.length} total opportunities</div>
        </article>
      </section>

      <section className="card-premium" style={{ marginTop: 22, padding: '20px 24px' }}>
        {pipeline.stages.length === 0 ? (
          <EmptyState icon={<Icon name="kanban" size={22} />} title="No stages configured" text="Add stages to your pipeline to track deals." />
        ) : (
          <div className="board">
            {pipeline.stages.map((stage: any) => {
              const stageDeals = deals.filter((d: any) => d.stageId === stage.id);
              const value = stageDeals.reduce((s: number, d: any) => s + d.value, 0);
              return (
                <div
                  key={stage.id}
                  className={`column${overStage === stage.id ? ' is-over' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverStage(stage.id);
                  }}
                  onDragLeave={() => setOverStage((s) => (s === stage.id ? null : s))}
                  onDrop={() => drop(stage.id)}
                >
                  <div className="column__head">
                    <span className="column__dot" style={{ background: stage.color }} />
                    <span className="column__name">{stage.name}</span>
                    <span className="column__count">{stageDeals.length}</span>
                  </div>
                  <div className="column__total">{currency(value)}</div>
                  <div className="hint" style={{ margin: '2px 0 8px' }}>
                    {stage.probability == null || !Number.isFinite(Number(stage.probability)) ? 'Probability not configured' : `${Math.max(0, Math.min(100, Number(stage.probability)))}% win probability`}
                  </div>
                  <div className="column__list">
                    {stageDeals.map((d: any) => {
                      const contact = contactOf(d.contactId);
                      return (
                        <article
                          key={d.id}
                          className={`deal${dragId === d.id ? ' is-dragging' : ''}`}
                          draggable
                          onDragStart={() => setDragId(d.id)}
                          onDragEnd={() => {
                            setDragId(null);
                            setOverStage(null);
                          }}
                        >
                          <div className="deal__name">{d.name}</div>
                          {contact && (
                            <button type="button" className="deal__contact contact-preview-trigger" onClick={() => setPreviewContact(contact)} aria-label={`Preview ${contact.firstName} ${contact.lastName}`}>
                              {contact.firstName} {contact.lastName} · {contact.company}
                            </button>
                          )}
                          <div className="deal__foot">
                            <span className="deal__value">{currency(d.value)}</span>
                            <span className="row" style={{ gap: 5 }}>
                              {d.status !== 'open' && <Badge tone={d.status === 'won' ? 'green' : 'red'}>{d.status}</Badge>}
                              <Avatar name={d.owner} size="xs" />
                            </span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  <button className="column__add" onClick={() => setAdding(stage.id)}>
                    <Icon name="plus" size={14} /> Add deal
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {boardError && <div className="hint" role="alert" style={{ marginTop: 12, color: 'var(--danger, #dc2626)' }}>{boardError}</div>}
        <div className="hint" style={{ marginTop: 12 }}>
          Stage probability drives the weighted forecast. A stage Blueprint can require deal data and a checklist before a deal advances.
        </div>
      </section>

      {adding && (
        <AddDeal
          pipeline={pipeline}
          stageId={adding}
          contacts={contacts}
          totalOpportunities={allOpportunities.length}
          totalPipelines={pipelines.length}
          isSaving={mutations.create.isPending}
          onClose={() => setAdding(null)}
          onSave={async (payload) => {
            const stageName = pipeline.stages.find((s: any) => s.id === payload.stageId)?.name || payload.stageId;
            await mutations.create.mutateAsync({ ...payload, stage: stageName });
            setAdding(null);
          }}
        />
      )}

      {editingBlueprint && (
        <PipelineBlueprintEditor
          pipeline={pipeline}
          isSaving={savingBlueprint}
          onClose={() => setEditingBlueprint(false)}
          onSave={saveBlueprint}
        />
      )}

      {transitionPrompt && (
        <StageTransitionDialog
          key={transitionPrompt.deal.id + ':' + transitionPrompt.stageId}
          prompt={transitionPrompt}
          contacts={contacts}
          isSaving={savingTransition}
          onClose={() => setTransitionPrompt(null)}
          onSave={saveTransition}
        />
      )}

      <ContactPreviewModal contact={previewContact} onClose={() => setPreviewContact(null)} />
    </main>
  );
}

function AddDeal({
  pipeline,
  stageId,
  contacts,
  totalOpportunities,
  totalPipelines,
  isSaving,
  onClose,
  onSave,
}: {
  pipeline: any;
  stageId: string;
  contacts: any[];
  totalOpportunities: number;
  totalPipelines: number;
  isSaving: boolean;
  onClose: () => void;
  onSave: (o: {
    name: string;
    pipelineId: string;
    stageId: string;
    contactId: string;
    value: number;
    status: 'open';
    owner: string;
    source?: string;
    closeDate?: string;
    customValues?: Record<string, string>;
    completedChecklist?: string[];
  }) => Promise<void>;
}) {
  const { user } = useAuth();
  const [name, setName] = useState('');
  const [contactId, setContactId] = useState(contacts[0]?.id ?? '');
  const [value, setValue] = useState('0');
  const [stage, setStage] = useState(stageId);
  const [owner, setOwner] = useState(user?.name || 'Operator');
  const [source, setSource] = useState('');
  const [closeDate, setCloseDate] = useState('');
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [completedChecklist, setCompletedChecklist] = useState<string[]>([]);
  const [error, setError] = useState('');

  const selectedStage = pipeline.stages.find((item: any) => item.id === stage) || pipeline.stages[0];
  const requiredFields: string[] = selectedStage?.transitionRules?.requiredFields || [];
  const requiredChecklist: any[] = (selectedStage?.transitionRules?.checklist || []).filter((item: any) => item.required !== false);

  useEffect(() => {
    setSource('');
    setCloseDate('');
    setCustomValues({});
    setCompletedChecklist([]);
    setError('');
  }, [stage]);

  const isFieldPresent = (field: string) => {
    if (field === 'name') return Boolean(name.trim());
    if (field === 'value') return Boolean(String(value).trim());
    if (field === 'contactId') return Boolean(String(contactId).trim());
    if (field === 'source') return Boolean(source.trim());
    if (field === 'closeDate') return Boolean(closeDate.trim());
    if (field.startsWith('customValues.')) return Boolean(String(customValues[field.slice('customValues.'.length)] || '').trim());
    return false;
  };
  const valid = name.trim().length > 0
    && !isSaving
    && requiredFields.every(isFieldPresent)
    && requiredChecklist.every((item: any) => completedChecklist.includes(item.id));

  const save = async () => {
    if (!valid) return;
    try {
      setError('');
      await onSave({
        name: name.trim(),
        pipelineId: pipeline.id,
        stageId: stage,
        contactId,
        value: Number(value) || 0,
        status: 'open',
        owner,
        ...(source.trim() ? { source: source.trim() } : {}),
        ...(closeDate ? { closeDate } : {}),
        ...(Object.keys(customValues).length ? { customValues } : {}),
        completedChecklist,
      });
    } catch (err: any) {
      setError(err?.message || 'The opportunity could not be created.');
    }
  };

  return (
    <Modal
      title="Add opportunity"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={!valid} onClick={save}>
            {isSaving ? 'Creating...' : 'Create deal'}
          </button>
        </>
      }
    >
      <div className="field">
        <label>Deal name</label>
        <input className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Growth package — Acme" autoFocus />
      </div>
      <div className="field">
        <label>Contact</label>
        <select className="select" value={contactId} onChange={(event) => setContactId(event.target.value)}>
          <option value="">No contact selected</option>
          {contacts.map((contact: any) => (
            <option key={contact.id} value={contact.id}>
              {contact.firstName} {contact.lastName} {contact.company ? `— ${contact.company}` : ''}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid--2">
        <div className="field">
          <label>Value (USD)</label>
          <input className="input" type="number" min="0" value={value} onChange={(event) => setValue(event.target.value)} />
        </div>
        <div className="field">
          <label>Stage</label>
          <select className="select" value={stage} onChange={(event) => setStage(event.target.value)}>
            {pipeline.stages.map((item: any) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label>Owner</label>
        <input className="input" value={owner} onChange={(event) => setOwner(event.target.value)} />
      </div>
      {requiredFields.filter((field) => !['name', 'value', 'contactId'].includes(field)).map((field) => (
        <div className="field" key={field}>
          <label>Required: {field.startsWith('customValues.') ? field.slice('customValues.'.length).replace(/_/g, ' ') : field}</label>
          <input
            className="input"
            type={field === 'closeDate' ? 'date' : 'text'}
            value={field === 'source' ? source : field === 'closeDate' ? closeDate : customValues[field.slice('customValues.'.length)] || ''}
            onChange={(event) => {
              if (field === 'source') setSource(event.target.value);
              else if (field === 'closeDate') setCloseDate(event.target.value);
              else setCustomValues((current) => ({ ...current, [field.slice('customValues.'.length)]: event.target.value }));
            }}
          />
        </div>
      ))}
      {requiredChecklist.length > 0 && (
        <div className="field">
          <label>Stage checklist</label>
          {requiredChecklist.map((item: any) => (
            <label key={item.id} className="row" style={{ alignItems: 'center', gap: 10, margin: '8px 0' }}>
              <input
                type="checkbox"
                checked={completedChecklist.includes(item.id)}
                onChange={(event) => setCompletedChecklist((current) => event.target.checked
                  ? [...current.filter((id) => id !== item.id), item.id]
                  : current.filter((id) => id !== item.id))}
              />
              <span>{item.title}</span>
            </label>
          ))}
        </div>
      )}
      <div className="hint">Workspace: {num(totalOpportunities)} opportunities across {totalPipelines} pipelines.</div>
      {error && <div className="hint" role="alert" style={{ color: 'var(--danger, #dc2626)' }}>{error}</div>}
    </Modal>
  );
}

function PipelineBlueprintEditor({
  pipeline,
  isSaving,
  onClose,
  onSave,
}: {
  pipeline: any;
  isSaving: boolean;
  onClose: () => void;
  onSave: (stageId: string, probability: number, requiredFields: string[], checklist: any[]) => Promise<void>;
}) {
  const [stageId, setStageId] = useState(pipeline.stages[0]?.id || '');
  const selectedStage = pipeline.stages.find((stage: any) => stage.id === stageId) || pipeline.stages[0];
  const [probability, setProbability] = useState(String(selectedStage?.probability ?? 100));
  const [requiredFieldsText, setRequiredFieldsText] = useState((selectedStage?.transitionRules?.requiredFields || []).join(', '));
  const [checklistText, setChecklistText] = useState((selectedStage?.transitionRules?.checklist || [])
    .map((item: any) => item.id + ' | ' + item.title).join(String.fromCharCode(10)));
  const [error, setError] = useState('');

  useEffect(() => {
    setProbability(String(selectedStage?.probability ?? 100));
    setRequiredFieldsText((selectedStage?.transitionRules?.requiredFields || []).join(', '));
    setChecklistText((selectedStage?.transitionRules?.checklist || [])
      .map((item: any) => item.id + ' | ' + item.title).join(String.fromCharCode(10)));
    setError('');
  }, [stageId, selectedStage]);

  const save = async () => {
    const parsedProbability = Number(probability);
    if (!Number.isFinite(parsedProbability) || parsedProbability < 0 || parsedProbability > 100) {
      setError('Win probability must be between 0 and 100.');
      return;
    }
    try {
      const requiredFields = requiredFieldsText.split(',').map((field) => field.trim()).filter(Boolean);
      const checklist = checklistText.split(String.fromCharCode(10)).map((line) => line.trim()).filter(Boolean).map((line) => {
        const separator = line.indexOf('|');
        if (separator < 1) throw new Error('Use the format checklist-id | Checklist item.');
        return {
          id: line.slice(0, separator).trim(),
          title: line.slice(separator + 1).trim(),
          required: true,
        };
      });
      setError('');
      await onSave(stageId, parsedProbability, requiredFields, checklist);
    } catch (err: any) {
      setError(err?.message || 'The Blueprint could not be saved.');
    }
  };

  return (
    <Modal
      title="Pipeline Blueprint"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={isSaving || !stageId} onClick={save}>
            {isSaving ? 'Saving...' : 'Save stage rules'}
          </button>
        </>
      }
    >
      <p className="hint">Control win probability and the minimum information your team must complete before an opportunity enters a stage.</p>
      <div className="field">
        <label>Pipeline stage</label>
        <select className="select" value={stageId} onChange={(event) => setStageId(event.target.value)}>
          {pipeline.stages.map((stage: any) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
        </select>
      </div>
      <div className="field">
        <label>Win probability (%)</label>
        <input className="input" type="number" min="0" max="100" value={probability} onChange={(event) => setProbability(event.target.value)} />
      </div>
      <div className="field">
        <label>Required opportunity fields</label>
        <input className="input" value={requiredFieldsText} onChange={(event) => setRequiredFieldsText(event.target.value)} placeholder="contactId, value, customValues.discovery_notes" />
        <div className="hint">Allowed: name, value, contactId, closeDate, source, and customValues.field_key. Separate fields with commas.</div>
      </div>
      <div className="field">
        <label>Mandatory checklist</label>
        <textarea className="input" rows={5} value={checklistText} onChange={(event) => setChecklistText(event.target.value)} placeholder={['discovery-complete | Discovery meeting completed', 'pricing-reviewed | Pricing approved'].join(String.fromCharCode(10))} />
        <div className="hint">One item per line, using a stable ID followed by a vertical bar and its label.</div>
      </div>
      {error && <div className="hint" role="alert" style={{ color: 'var(--danger, #dc2626)' }}>{error}</div>}
    </Modal>
  );
}

function StageTransitionDialog({
  prompt,
  contacts,
  isSaving,
  onClose,
  onSave,
}: {
  prompt: any;
  contacts: any[];
  isSaving: boolean;
  onClose: () => void;
  onSave: (patch: Record<string, any>) => Promise<void>;
}) {
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [completedChecklist, setCompletedChecklist] = useState<string[]>([]);
  const [error, setError] = useState('');

  const updateField = (field: string, value: string) => {
    setFieldValues((current) => ({ ...current, [field]: value }));
  };
  const toggleChecklist = (id: string, checked: boolean) => {
    setCompletedChecklist((current) => checked
      ? [...current.filter((item) => item !== id), id]
      : current.filter((item) => item !== id));
  };

  const save = async () => {
    const missingInput = (prompt.missingFields || []).find((field: string) => !String(fieldValues[field] ?? '').trim());
    if (missingInput) {
      setError('Complete all required fields before continuing.');
      return;
    }
    const incomplete = (prompt.missingChecklist || []).some((item: any) => !completedChecklist.includes(item.id));
    if (incomplete) {
      setError('Complete each required checklist item before continuing.');
      return;
    }
    const patch: Record<string, any> = { completedChecklist };
    const customValues: Record<string, any> = {};
    for (const [field, value] of Object.entries(fieldValues)) {
      if (field.startsWith('customValues.')) customValues[field.slice('customValues.'.length)] = value;
      else if (field === 'value') patch.value = Number(value);
      else if (field === 'closeDate') patch.closeDate = value || null;
      else patch[field] = value;
    }
    if (Object.keys(customValues).length) patch.customValues = customValues;
    try {
      setError('');
      await onSave(patch);
    } catch (err: any) {
      setError(err?.message || 'The stage transition could not be completed.');
    }
  };

  const renderField = (field: string) => {
    const label = field.startsWith('customValues.') ? field.slice('customValues.'.length).replace(/_/g, ' ') : field;
    if (field === 'contactId') {
      return (
        <select className="select" value={fieldValues[field] || ''} onChange={(event) => updateField(field, event.target.value)}>
          <option value="">Select a contact</option>
          {contacts.map((contact: any) => <option key={contact.id} value={contact.id}>{contact.firstName} {contact.lastName}{contact.company ? ' — ' + contact.company : ''}</option>)}
        </select>
      );
    }
    return (
      <input
        className="input"
        type={field === 'value' ? 'number' : field === 'closeDate' ? 'date' : 'text'}
        min={field === 'value' ? '0' : undefined}
        value={fieldValues[field] || ''}
        onChange={(event) => updateField(field, event.target.value)}
        placeholder={`Enter ${label.replace(/([A-Z])/g, ' $1').toLowerCase()}`}
      />
    );
  };

  return (
    <Modal
      title={`Complete requirements: ${prompt.stageName}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={isSaving} onClick={save}>
            {isSaving ? 'Saving...' : 'Complete and move deal'}
          </button>
        </>
      }
    >
      <p className="hint">This stage has a Blueprint. Fill the missing deal information and confirm the required work before the move can be saved.</p>
      {(prompt.missingFields || []).map((field: string) => (
        <div className="field" key={field}>
          <label>{field.startsWith('customValues.') ? field.slice('customValues.'.length).replace(/_/g, ' ') : field}</label>
          {renderField(field)}
        </div>
      ))}
      {(prompt.missingChecklist || []).length > 0 && (
        <div className="field">
          <label>Required checklist</label>
          {(prompt.missingChecklist || []).map((item: any) => (
            <label key={item.id} className="row" style={{ alignItems: 'center', gap: 10, margin: '8px 0' }}>
              <input type="checkbox" checked={completedChecklist.includes(item.id)} onChange={(event) => toggleChecklist(item.id, event.target.checked)} />
              <span>{item.title}</span>
            </label>
          ))}
        </div>
      )}
      {error && <div className="hint" role="alert" style={{ color: 'var(--danger, #dc2626)' }}>{error}</div>}
    </Modal>
  );
}
