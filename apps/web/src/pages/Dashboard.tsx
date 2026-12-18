import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import {
  useConversations,
  useDashboardStats,
  useOpportunities,
  useWorkflowRuns,
  useWorkflows,
} from '../hooks/useWorkspaceData';
import { getDashboardMetrics } from '../lib/dashboardMetrics.mjs';

type AttentionItem = {
  label: string;
  detail: string;
  status: 'Review' | 'Healthy' | 'Setup' | 'Checking' | 'Unavailable';
  to: string;
};

function formatCount(value: number | null): string {
  return value === null ? '—' : new Intl.NumberFormat().format(value);
}

function StatusPill({ status }: { status: AttentionItem['status'] }) {
  return <span className={`atlas-status atlas-status--${status.toLowerCase()}`}>{status}</span>;
}

export default function Dashboard() {
  const statsQuery = useDashboardStats();
  const oppsQuery = useOpportunities();
  const convsQuery = useConversations();
  const workflowsQuery = useWorkflows();
  const runsQuery = useWorkflowRuns();
  const integrationsQuery = useQuery({
    queryKey: ['workspace', 'integrations'],
    queryFn: () => api.integrations.list(),
    staleTime: 60_000,
  });

  const opportunities = oppsQuery.data?.data ?? [];
  const conversations = convsQuery.data?.data ?? convsQuery.data?.conversations ?? [];
  const workflows = workflowsQuery.data?.data ?? [];
  const workflowRuns = runsQuery.data?.runs ?? [];
  const integrations = integrationsQuery.data?.integrations ?? [];
  const pendingApprovals = runsQuery.isError
    ? null
    : workflowRuns.filter((run: any) => run?.status === 'waiting_approval').length;
  const approvalStatusLoaded = !runsQuery.isLoading;

  const metrics = useMemo(() => {
    const base = getDashboardMetrics({
      contacts: Array.from({ length: statsQuery.data?.contacts?.total ?? 0 }),
      opportunities,
      conversations,
      workflows,
      workflowRuns,
      integrations,
      pendingApprovals,
      now: Date.now()
    });
    return base;
  }, [
    statsQuery.data?.contacts?.total,
    opportunities,
    conversations,
    workflows,
    workflowRuns,
    integrations,
    pendingApprovals
  ]);

  const attentionItems: AttentionItem[] = [
    {
      label: metrics.unreadInbox === 1 ? '1 unread conversation' : `${formatCount(metrics.unreadInbox)} unread conversations`,
      detail: 'Messages that may need a response',
      status: metrics.unreadInbox > 0 ? 'Review' : 'Healthy',
      to: '/conversations'
    },
    {
      label: metrics.pendingApprovals === null ? 'Approval queue unavailable' :
        metrics.pendingApprovals === 1 ? '1 approval waiting' : `${formatCount(metrics.pendingApprovals)} approvals waiting`,
      detail: approvalStatusLoaded ? 'Human review before execution' : 'Checking approval status',
      status: metrics.pendingApprovals === null ? (approvalStatusLoaded ? 'Unavailable' : 'Checking') : metrics.pendingApprovals > 0 ? 'Review' : 'Healthy',
      to: '/workflows'
    },
    {
      label: metrics.disconnectedIntegrations === 1 ? '1 integration needs setup' :
        `${formatCount(metrics.disconnectedIntegrations)} integrations need setup`,
      detail: 'Available connections not yet connected',
      status: metrics.disconnectedIntegrations > 0 ? 'Setup' : 'Healthy',
      to: '/integrations'
    },
    {
      label: metrics.failedRuns24h === 1 ? '1 failed automation run' :
        `${formatCount(metrics.failedRuns24h)} failed automation runs`,
      detail: 'Execution failures in the last 24 hours',
      status: metrics.failedRuns24h > 0 ? 'Review' : 'Healthy',
      to: '/workflows'
    }
  ];

  const kpis = [
    { label: 'Contacts', value: formatCount(metrics.contacts), note: 'Customer records', icon: 'users' },
    { label: 'Open deals', value: formatCount(metrics.openDeals), note: 'Active pipeline', icon: 'kanban' },
    { label: 'Unread inbox', value: formatCount(metrics.unreadInbox), note: 'Needs response', icon: 'message' },
    { label: 'AI workflow runs', value: formatCount(metrics.aiRuns24h), note: 'Last 24 hours', icon: 'zap' },
    { label: 'Approval queue', value: formatCount(metrics.pendingApprovals), note: 'Awaiting review', icon: 'clock' }
  ];

  const stageStats = useMemo(() => {
    const counts = new Map<string, number>();
    opportunities.forEach((opportunity: any) => {
      const stage = typeof opportunity.stage === 'string' && opportunity.stage.trim()
        ? opportunity.stage.trim()
        : 'Unassigned';
      counts.set(stage, (counts.get(stage) || 0) + 1);
    });
    const total = opportunities.length;
    const colors = ['#367a73', '#547f91', '#8b7652', '#756987', '#a26c56', '#5d7580'];
    return Array.from(counts, ([name, count], index) => ({
      name,
      count,
      pct: total === 0 ? 0 : Math.round((count / total) * 100),
      color: colors[index % colors.length]
    }));
  }, [opportunities]);

  const openOperzaCopilot = () => {
    window.dispatchEvent(new Event('operza:open-copilot'));
    window.dispatchEvent(new Event('atlas:open-copilot'));
  };

  return (
    <main className="operza-dashboard atlas-dashboard">
      <header className="atlas-dashboard__header">
        <div className="atlas-dashboard__heading">
          <div className="atlas-dashboard__breadcrumb">Workspace <span>/</span> Control plane</div>
          <h1>Overview</h1>
          <p className="atlas-page-description">Your sales, customer conversations and workflow activity in one view.</p>
        </div>
        <div className="atlas-dashboard__toolbar">
          <Link className="atlas-quick-action-button" to="/workflows">
            <Icon name="workflow" size={14} /> Open workflows
          </Link>
        </div>
      </header>

      <section className="atlas-kpis" aria-label="Workspace metrics">
        {kpis.map((item) => (
          <article className="operza-kpi atlas-kpi" key={item.label}>
            <div className="operza-kpi__header">
              <span className="operza-kpi__icon">
                <Icon name={item.icon} size={15} />
              </span>
            </div>
            <div className="atlas-kpi__label">{item.label}</div>
            <div className="atlas-kpi__value tabular">{item.value}</div>
            <div className="atlas-kpi__note">{item.note}</div>
          </article>
        ))}
      </section>

      {/* Interactive Deal Velocity Funnel */}
      <section className="card-premium" style={{ marginTop: 22, padding: '20px 24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>Opportunity stages</div>
            <div style={{ fontSize: 12, color: 'var(--text-2)' }}>Current distribution across opportunity records</div>
          </div>
        </div>

        {stageStats.length ? (
          <div className="pipeline-bars">
            {stageStats.map((st) => (
              <div key={st.name} className="pipeline-bar-row">
                <span className="pipeline-bar-label">{st.name}</span>
                <div className="pipeline-bar-track" aria-label={`${st.count} opportunities, ${st.pct}% of records`}>
                  <div className="pipeline-bar-fill" style={{ width: `${st.pct}%`, backgroundColor: st.color }} />
                </div>
                <span className="pipeline-bar-val tabular">{st.count} {st.count === 1 ? 'deal' : 'deals'}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="atlas-empty-note">No opportunities to summarize yet.</p>
        )}
      </section>

      <div className="atlas-dashboard__columns">
        <section className="atlas-panel atlas-operating-panel" aria-labelledby="operza-operating-title">
          <div className="atlas-panel__heading">
            <h2 id="operza-operating-title">Operating picture</h2>
            <p>What needs attention right now</p>
          </div>
          <div className="atlas-attention-list">
            {attentionItems.map((item) => (
              <Link className="atlas-attention-row" to={item.to} key={item.label}>
                <span className="atlas-attention-row__copy">
                  <strong>{item.label}</strong>
                  <span>{item.detail}</span>
                </span>
                <StatusPill status={item.status} />
              </Link>
            ))}
          </div>
        </section>

        <section className="atlas-panel atlas-quick-panel" id="atlas-quick-actions" aria-labelledby="operza-quick-title">
          <div className="atlas-panel__heading">
            <h2 id="operza-quick-title">Quick actions</h2>
          </div>
          <div className="atlas-quick-list">
            <Link to="/contacts" state={{ openAddContact: true }}><Icon name="users" size={15} /> Add contact <Icon name="arrow-right" size={14} /></Link>
            <Link to="/opportunities"><Icon name="plus" size={15} /> Create opportunity <Icon name="arrow-up-right" size={14} /></Link>
            <Link to="/workflows"><Icon name="zap" size={15} /> Start automation <Icon name="arrow-up-right" size={14} /></Link>
            <button type="button" onClick={openOperzaCopilot}><Icon name="sparkles" size={15} /> Ask Operza Copilot <Icon name="arrow-up-right" size={14} /></button>
          </div>
        </section>
      </div>

      <p className="atlas-dashboard__footnote">Desktop-first workspace. Mobile keeps navigation, notifications and quick actions close at hand.</p>
    </main>
  );
}
