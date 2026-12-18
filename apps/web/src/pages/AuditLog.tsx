import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { Avatar, Badge, EmptyState } from '../components/ui';
import { fullDate, num, sameDay, timeOf } from '../lib/format';
import { useStore } from '../lib/store';
import { api } from '../lib/api';

export default function AuditLog() {
  const { state, dispatch } = useStore();
  const [query, setQuery] = useState('');
  const [entity, setEntity] = useState('all');
  const [actor, setActor] = useState('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [liveLogs, setLiveLogs] = useState<any[]>([]);

  useEffect(() => {
    let active = true;
    api.audit.list({ limit: 150 }).then((res) => {
      if (!active || !res?.data) return;
      const formatted = res.data.map((e: any) => ({
        id: e.id,
        action: e.action,
        entity: e.action.split('.')[0] || 'System',
        detail: typeof e.details === 'object' ? JSON.stringify(e.details) : String(e.details || ''),
        actor: e.userName || 'System',
        at: e.timestamp || new Date().toISOString()
      }));
      setLiveLogs(formatted);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const combinedLogs = useMemo(() => {
    const ids = new Set(liveLogs.map(l => l.id));
    const localRemaining = state.auditLog.filter(l => !ids.has(l.id));
    return [...liveLogs, ...localRemaining];
  }, [liveLogs, state.auditLog]);

  const entities = useMemo(
    () => Array.from(new Set(combinedLogs.map((e) => e.entity))).sort(),
    [combinedLogs],
  );
  const actors = useMemo(
    () => Array.from(new Set(combinedLogs.map((e) => e.actor))).sort(),
    [combinedLogs],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return combinedLogs
      .filter((entry) => {
        if (entity !== 'all' && entry.entity !== entity) return false;
        if (actor !== 'all' && entry.actor !== actor) return false;
        if (!q) return true;
        return `${entry.action} ${entry.entity} ${entry.detail ?? ''} ${entry.actor}`.toLowerCase().includes(q);
      })
      .sort((a, b) => b.at.localeCompare(a.at));
  }, [combinedLogs, entity, actor, query]);

  const today = combinedLogs.filter((e) => sameDay(new Date(e.at), new Date())).length;

  const handleExportCsv = () => {
    const headers = ['Timestamp', 'Actor', 'Action', 'Entity', 'Detail'];
    const csvRows = [
      headers.join(','),
      ...rows.map((r) => [
        JSON.stringify(r.at),
        JSON.stringify(r.actor),
        JSON.stringify(r.action),
        JSON.stringify(r.entity),
        JSON.stringify(r.detail || ''),
      ].join(',')),
    ];
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `operza-audit-log-${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <main className="operza-dashboard atlas-dashboard">
      <header className="atlas-dashboard__header">
        <div className="atlas-dashboard__heading">
          <div className="atlas-dashboard__breadcrumb">Workspace <span>/</span> Governance &amp; Security</div>
          <h1>System Audit Trail</h1>
        </div>
        <div className="atlas-dashboard__toolbar">
          <button className="btn btn--secondary btn--sm" onClick={handleExportCsv} disabled={rows.length === 0} title="Export audit trail to CSV">
            <Icon name="download" size={14} /> Export CSV
          </button>
          <button className="btn btn--secondary btn--sm" onClick={() => setConfirmClear(true)} disabled={combinedLogs.length === 0}>
            <Icon name="trash" size={14} /> Clear Log
          </button>
        </div>
      </header>

      <section className="atlas-hero">
        <div className="atlas-eyebrow">SECURITY &amp; COMPLIANCE</div>
        <h2>Immutable System Activity Ledger</h2>
        <p>Comprehensive chronological trail of user sessions, resource creations, mutations, and policy governance events.</p>
      </section>

      <section className="atlas-kpis" aria-label="Audit log metrics">
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Audit Events</span>
            <span className="atlas-status atlas-status--healthy">Logged</span>
          </div>
          <div className="atlas-kpi__value">{num(state.auditLog.length)}</div>
          <div className="atlas-kpi__note">Recent chronological trail</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Events Today</span>
            <span className="atlas-status atlas-status--healthy">Live</span>
          </div>
          <div className="atlas-kpi__value">{num(today)}</div>
          <div className="atlas-kpi__note">Dispatched since midnight</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Active Actors</span>
            <span className="atlas-status atlas-status--healthy">Verified</span>
          </div>
          <div className="atlas-kpi__value">{num(actors.length)}</div>
          <div className="atlas-kpi__note">Team members &amp; system bots</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Entities Tracked</span>
            <span className="atlas-status atlas-status--healthy">Governed</span>
          </div>
          <div className="atlas-kpi__value">{num(entities.length)}</div>
          <div className="atlas-kpi__note">Domain model entities</div>
        </article>
      </section>

      <div className="card-premium" style={{ marginTop: 22 }}>
        <div className="card__head" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div className="search" style={{ flex: '1 1 220px', maxWidth: 300 }}>
            <Icon name="search" size={15} />
            <input
              className="input"
              placeholder="Search actions or details…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select className="select" style={{ width: 160 }} value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="all">All entities</option>
            {entities.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select className="select" style={{ width: 150 }} value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="all">All actors</option>
            {actors.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <span className="spacer" />
          <span className="hint">{rows.length} shown</span>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={<Icon name="clipboard" size={22} />}
            title={state.auditLog.length === 0 ? 'No events recorded' : 'No events match'}
            text={
              state.auditLog.length === 0
                ? 'Changes you make across the workspace will appear here.'
                : 'Try clearing the search or filters.'
            }
            action={
              state.auditLog.length > 0 ? (
                <button
                  className="btn btn--sm"
                  onClick={() => {
                    setQuery('');
                    setEntity('all');
                    setActor('all');
                  }}
                >
                  Reset filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((entry) => (
                  <tr key={entry.id}>
                    <td className="cell-sub" style={{ whiteSpace: 'nowrap' }}>
                      {fullDate(entry.at)} · {timeOf(entry.at)}
                    </td>
                    <td>
                      <span className="person" style={{ cursor: 'default' }}>
                        <Avatar name={entry.actor} size="xs" />
                        <span>{entry.actor}</span>
                      </span>
                    </td>
                    <td className="cell-main">{entry.action}</td>
                    <td>
                      <Badge>{entry.entity}</Badge>
                    </td>
                    <td className="cell-sub">{entry.detail ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirmClear && (
        <Modal
          title="Clear the audit log?"
          onClose={() => setConfirmClear(false)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
              <button
                className="btn btn--primary"
                style={{ background: 'var(--red)', borderColor: 'var(--red)' }}
                onClick={async () => {
                  setClearError(null);
                  try {
                    await api.audit.clear();
                    setLiveLogs([]);
                    dispatch({ type: 'audit/clear' });
                    setConfirmClear(false);
                  } catch (err: any) {
                    console.error('Failed to clear audit log on server:', err);
                    setClearError(err?.message || 'Failed to clear audit log on the server.');
                  }
                }}
              >
                Clear log
              </button>
            </>
          }
        >
          <p style={{ fontSize: 13, lineHeight: 1.6 }}>
            This removes all {num(state.auditLog.length)} recorded events. New changes will still be logged afterwards.
          </p>
          {clearError && (
            <p role="alert" style={{ color: 'var(--red, #b91c1c)', fontSize: 12.5, marginTop: 8 }}>
              {clearError}
            </p>
          )}
        </Modal>
      )}
    </main>
  );
}
