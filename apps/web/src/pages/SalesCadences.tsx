import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { Badge, EmptyState } from '../components/ui';
import { request } from '../lib/api';
import { useContacts, useOpportunities } from '../hooks/useWorkspaceData';

type CadenceStep = {
  id: string;
  type: 'task' | 'call' | 'email';
  title: string;
  instructions: string;
  delayDays: number;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
};

type SalesCadence = {
  id: string;
  name: string;
  description: string;
  status: 'draft' | 'active' | 'paused' | 'archived';
  steps: CadenceStep[];
  exitConditions: {
    onReply: boolean;
    onAppointmentBooked: boolean;
    onDealClosed: boolean;
    onOptOut: boolean;
  };
};

type Enrollment = {
  id: string;
  cadenceId: string;
  cadenceName: string;
  contactId: string;
  opportunityId?: string | null;
  status: 'active' | 'paused' | 'completed' | 'stopped';
  completedSteps: number;
  totalSteps: number;
  stopReason?: string | null;
  createdAt?: string;
};

function parseSteps(value: string): CadenceStep[] {
  return value.split(String.fromCharCode(10)).map(line => line.trim()).filter(Boolean).map((line, index) => {
    const [typeRaw, idRaw, titleRaw, delayRaw, ...instructionParts] = line.split('|');
    const type = typeRaw?.trim().toLowerCase();
    const id = idRaw?.trim();
    const title = titleRaw?.trim();
    const delayDays = Number(delayRaw?.trim() || 0);
    if (!['task', 'call', 'email'].includes(type)) throw new Error(`Line ${index + 1}: type must be task, call or email.`);
    if (!id || !/^[a-z][a-z0-9_-]{0,63}$/.test(id)) throw new Error(`Line ${index + 1}: provide a stable lower-case step ID.`);
    if (!title) throw new Error(`Line ${index + 1}: step title is required.`);
    if (!Number.isInteger(delayDays) || delayDays < 0 || delayDays > 365) throw new Error(`Line ${index + 1}: delay must be 0–365 days.`);
    return { id, type: type as CadenceStep['type'], title, delayDays, instructions: instructionParts.join('|').trim(), priority: 'medium' };
  });
}

export default function SalesCadences() {
  const queryClient = useQueryClient();
  const contactsQuery = useContacts();
  const opportunitiesQuery = useOpportunities();
  const [createOpen, setCreateOpen] = useState(false);
  const [enrollCadence, setEnrollCadence] = useState<SalesCadence | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [stepsText, setStepsText] = useState('call | first-call | Initial discovery call | 0 | Confirm needs and decision process\nemail | recap-email | Send a meeting recap | 2 | Write a short, personalised recap\ntask | proposal-check | Check proposal decision | 3 | Record outcome and next step');
  const [newStatus, setNewStatus] = useState<'draft' | 'active'>('active');
  const [contactId, setContactId] = useState('');
  const [opportunityId, setOpportunityId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');

  const cadenceQuery = useQuery<{ cadences: SalesCadence[] }>({
    queryKey: ['crm', 'sales-cadences'],
    queryFn: () => request('/api/crm/cadences'),
    staleTime: 15_000,
  });
  const enrollmentQuery = useQuery<{ items: Enrollment[] }>({
    queryKey: ['crm', 'sales-cadence-enrollments'],
    queryFn: () => request('/api/crm/cadences/enrollments?limit=200'),
    staleTime: 10_000,
  });

  const cadences = cadenceQuery.data?.cadences || [];
  const enrollments = enrollmentQuery.data?.items || [];
  const contacts = contactsQuery.data?.data || [];
  const opportunities = opportunitiesQuery.data?.data || [];
  const openEnrollments = enrollments.filter(e => e.status === 'active' || e.status === 'paused');

  const contactName = (id: string) => {
    const contact = contacts.find((item: any) => item.id === id);
    return contact ? [contact.firstName, contact.lastName].filter(Boolean).join(' ') : id;
  };

  const activeCount = useMemo(() => enrollments.filter(e => e.status === 'active').length, [enrollments]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['crm', 'sales-cadences'] }),
      queryClient.invalidateQueries({ queryKey: ['crm', 'sales-cadence-enrollments'] }),
      queryClient.invalidateQueries({ queryKey: ['crm', 'tasks'] }),
    ]);
  };

  const createCadence = async () => {
    setError('');
    try {
      const steps = parseSteps(stepsText);
      await request('/api/crm/cadences', {
        method: 'POST',
        body: JSON.stringify({
          name, description, status: newStatus, steps,
          exitConditions: { onReply: true, onAppointmentBooked: true, onDealClosed: true, onOptOut: true }
        }),
      });
      setCreateOpen(false);
      setName('');
      setDescription('');
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'Could not create cadence.');
    }
  };

  const enrol = async () => {
    if (!enrollCadence || !contactId) return;
    setError('');
    try {
      const result = await request<{ enrollment: Enrollment; tasks: any[] }>(
        `/api/crm/cadences/${enrollCadence.id}/enrollments`,
        {
          method: 'POST',
          body: JSON.stringify({ contactId, opportunityId: opportunityId || null, assignedTo: assignedTo || null }),
        }
      );
      setEnrollCadence(null);
      setContactId('');
      setOpportunityId('');
      setAssignedTo('');
      await refresh();
      setError(`Enrolled successfully. ${result.tasks?.length || 0} manual follow-up tasks were created.`);
    } catch (err: any) {
      setError(err?.message || 'Could not enrol this contact.');
    }
  };

  const changeEnrollment = async (enrollment: Enrollment, status: 'active' | 'paused' | 'stopped') => {
    setBusyId(enrollment.id);
    setError('');
    try {
      await request(`/api/crm/cadence-enrollments/${enrollment.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason: status === 'stopped' ? 'manual_stop' : undefined }),
      });
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'Could not update enrolment.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <main className="operza-dashboard atlas-dashboard stack" style={{ gap: 18 }}>
      <header className="row row--between" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div className="stack" style={{ gap: 5 }}>
          <div className="eyebrow">CRM / SALES EXECUTION</div>
          <h1 style={{ margin: 0 }}>Sales Cadences</h1>
          <p className="hint" style={{ maxWidth: 720, margin: 0 }}>
            Build structured follow-up plans. Call and email steps create assigned tasks for a human operator; Operza does not send messages automatically from a cadence.
          </p>
        </div>
        <button className="btn btn--primary" onClick={() => { setError(''); setCreateOpen(true); }}>
          <Icon name="plus" size={14} /> New cadence
        </button>
      </header>

      {error && <div className="hint" role="status" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 10 }}>{error}</div>}

      <section className="grid grid--3">
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__label">Cadence definitions</div>
          <div className="atlas-kpi__value tabular">{cadences.length}</div>
          <div className="atlas-kpi__note">Saved playbooks</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__label">Active enrolments</div>
          <div className="atlas-kpi__value tabular">{activeCount}</div>
          <div className="atlas-kpi__note">Contacts currently being followed up</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__label">Open enrolments</div>
          <div className="atlas-kpi__value tabular">{openEnrollments.length}</div>
          <div className="atlas-kpi__note">Active and paused</div>
        </article>
      </section>

      <section className="card stack" style={{ padding: 16, gap: 12 }}>
        <div className="row row--between">
          <div>
            <h2 style={{ margin: 0, fontSize: 15 }}>Cadence library</h2>
            <div className="hint">Each step becomes a task with its own due date and CRM links.</div>
          </div>
          <button className="btn btn--ghost btn--sm" onClick={() => void refresh()}><Icon name="refresh" size={13} /> Refresh</button>
        </div>
        {cadenceQuery.isLoading ? <div className="hint">Loading cadence library…</div> : cadences.length === 0 ? (
          <EmptyState icon="calendar" title="No sales cadences yet" text="Create a reusable follow-up plan for new leads, proposals or renewals." />
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            {cadences.map(cadence => (
              <article key={cadence.id} className="card" style={{ padding: 14, background: 'var(--surface-2)' }}>
                <div className="row row--between" style={{ alignItems: 'flex-start', gap: 12 }}>
                  <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                    <strong>{cadence.name}</strong>
                    <div className="hint">{cadence.description || 'No description'}</div>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <Badge tone={cadence.status === 'active' ? 'green' : cadence.status === 'paused' ? 'amber' : 'default'}>{cadence.status}</Badge>
                      <span className="cell-sub">{cadence.steps.length} steps</span>
                      {cadence.steps.map(step => <span className="cell-sub" key={step.id}>{step.type}: {step.title}</span>)}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                    {cadence.status === 'draft' && (
                      <button className="btn btn--sm" onClick={async () => {
                        try {
                          await request(`/api/crm/cadences/${cadence.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
                          await refresh();
                        } catch (err: any) { setError(err.message || 'Could not activate cadence.'); }
                      }}>Activate</button>
                    )}
                    {cadence.status === 'active' && (
                      <button className="btn btn--sm" onClick={async () => {
                        try {
                          await request(`/api/crm/cadences/${cadence.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'paused' }) });
                          await refresh();
                        } catch (err: any) { setError(err.message || 'Could not pause cadence.'); }
                      }}>Pause</button>
                    )}
                    {cadence.status === 'paused' && (
                      <button className="btn btn--sm" onClick={async () => {
                        try {
                          await request(`/api/crm/cadences/${cadence.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
                          await refresh();
                        } catch (err: any) { setError(err.message || 'Could not resume cadence.'); }
                      }}>Resume</button>
                    )}
                    <button className="btn btn--sm btn--primary" disabled={cadence.status !== 'active'} onClick={() => { setContactId(''); setEnrollCadence(cadence); }}>
                      Enrol contact
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="card stack" style={{ padding: 16, gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 15 }}>Enrolment tracker</h2>
          <div className="hint">Progress reflects completion of the generated CRM tasks.</div>
        </div>
        {enrollmentQuery.isLoading ? <div className="hint">Loading enrolments…</div> : enrollments.length === 0 ? (
          <EmptyState icon="users" title="No enrolments yet" text="Choose an active cadence and enrol a contact to create the first follow-up tasks." />
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {enrollments.map(enrollment => (
              <article key={enrollment.id} className="row row--between" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 11, gap: 12, alignItems: 'center' }}>
                <div className="stack" style={{ gap: 3, minWidth: 0 }}>
                  <strong>{contactName(enrollment.contactId)}</strong>
                  <div className="cell-sub">{enrollment.cadenceName || cadences.find(c => c.id === enrollment.cadenceId)?.name || 'Sales cadence'}</div>
                  <div className="hint">{enrollment.completedSteps}/{enrollment.totalSteps} tasks completed {enrollment.stopReason ? `· ${enrollment.stopReason.replace(/_/g, ' ')}` : ''}</div>
                </div>
                <div className="row" style={{ gap: 7, alignItems: 'center', flexShrink: 0 }}>
                  <Badge tone={enrollment.status === 'active' ? 'green' : enrollment.status === 'paused' ? 'amber' : enrollment.status === 'completed' ? 'blue' : 'default'}>{enrollment.status}</Badge>
                  {enrollment.status === 'active' && <button className="btn btn--sm" disabled={busyId === enrollment.id} onClick={() => void changeEnrollment(enrollment, 'paused')}>Pause</button>}
                  {enrollment.status === 'paused' && <button className="btn btn--sm" disabled={busyId === enrollment.id} onClick={() => void changeEnrollment(enrollment, 'active')}>Resume</button>}
                  {['active', 'paused'].includes(enrollment.status) && <button className="btn btn--sm btn--ghost" disabled={busyId === enrollment.id} onClick={() => void changeEnrollment(enrollment, 'stopped')}>Stop</button>}
                  <Link className="btn btn--ghost btn--sm" to={`/contacts/${enrollment.contactId}`}>Contact</Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {createOpen && (
        <Modal title="Create sales cadence" onClose={() => setCreateOpen(false)} footer={
          <>
            <button className="btn" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button className="btn btn--primary" disabled={!name.trim()} onClick={() => void createCadence()}>Save cadence</button>
          </>
        }>
          <div className="field">
            <label>Name</label>
            <input className="input" value={name} onChange={event => setName(event.target.value)} placeholder="New lead follow-up" />
          </div>
          <div className="field">
            <label>Description</label>
            <input className="input" value={description} onChange={event => setDescription(event.target.value)} placeholder="First-week response plan" />
          </div>
          <div className="field">
            <label>Initial status</label>
            <select className="select" value={newStatus} onChange={event => setNewStatus(event.target.value as 'draft' | 'active')}>
              <option value="active">Active — ready for enrolments</option>
              <option value="draft">Draft — configure before use</option>
            </select>
          </div>
          <div className="field">
            <label>Steps (one per line)</label>
            <textarea className="textarea" rows={7} value={stepsText} onChange={event => setStepsText(event.target.value)} />
            <div className="hint">Format: type | stable-id | task title | delay days | operator instructions. Delay is cumulative from the prior step. Supported types: task, call, email.</div>
          </div>
        </Modal>
      )}

      {enrollCadence && (
        <Modal title={`Enrol contact — ${enrollCadence.name}`} onClose={() => setEnrollCadence(null)} footer={
          <>
            <button className="btn" onClick={() => setEnrollCadence(null)}>Cancel</button>
            <button className="btn btn--primary" disabled={!contactId} onClick={() => void enrol()}>Create follow-up tasks</button>
          </>
        }>
          <div className="field">
            <label>Contact</label>
            <select className="select" value={contactId} onChange={event => { setContactId(event.target.value); setOpportunityId(''); }}>
              <option value="">Choose contact…</option>
              {contacts.map((contact: any) => <option key={contact.id} value={contact.id}>{[contact.firstName, contact.lastName].filter(Boolean).join(' ')}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Related opportunity (optional)</label>
            <select className="select" value={opportunityId} onChange={event => setOpportunityId(event.target.value)}>
              <option value="">No opportunity</option>
              {opportunities.filter((opportunity: any) => !contactId || opportunity.contactId === contactId).map((opportunity: any) => (
                <option key={opportunity.id} value={opportunity.id}>{opportunity.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Assigned operator ID (optional)</label>
            <input className="input" value={assignedTo} onChange={event => setAssignedTo(event.target.value)} placeholder="Leave blank for current operator" />
          </div>
          <p className="hint">This will create {enrollCadence.steps.length} CRM tasks. Email and call steps remain manual and are not sent automatically.</p>
        </Modal>
      )}
    </main>
  );
}
