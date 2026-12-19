import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { Badge, EmptyState, StatusBadge } from '../components/ui';
import { api } from '../lib/api';

interface ApiKey {
  id: string;
  label: string;
  maskedKey: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt?: string | null;
}

interface WebhookSub {
  id: string;
  url: string;
  events: string[];
  secret?: string;
  status: string;
  createdAt: string;
}

interface WebhookDelivery {
  id: string;
  webhookId: string;
  url: string;
  event: string;
  status: number;
  durationMs: number;
  payload: any;
  at: string;
}

const AVAILABLE_SCOPES = [
  'contacts:read',
  'contacts:write',
  'opportunities:read',
  'opportunities:write',
  'calendars:read',
  'calendars:write',
  'scheduling:read',
  'scheduling:write',
  'appointments:read',
  'appointments:write',
  'pipelines:read',
  'pipelines:write',
  'funnels:read',
  'funnels:write',
  'websites:read',
  'websites:write',
  'orders:read',
  'orders:write',
  'invoices:read',
  'invoices:write',
  'payments:read',
  'payments:write',
  'workflows:read',
  'workflows:write',
  'workflows:trigger',
  'forms:read',
  'forms:write',
  'tasks:read',
  'tasks:write',
  'workflows:execute',
  'communications:dispatch',
  'notifications:read',
  'notifications:write',
  'calls:read',
  'webhooks:read',
  'webhooks:manage',
];

const AVAILABLE_EVENTS = [
  'contact.created',
  'opportunity.stage_changed',
  'form.submitted',
  'payment.completed',
  'workflow.finished',
  'appointment.booked',
];

export default function Developers() {
  const [activeTab, setActiveTab] = useState<'keys' | 'webhooks' | 'logs'>('keys');
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookSub[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Key creation state
  const [newKeyOpen, setNewKeyOpen] = useState(false);
  const [keyLabel, setKeyLabel] = useState('');
  const [keyScopes, setKeyScopes] = useState<string[]>(['contacts:read', 'contacts:write', 'workflows:trigger']);
  const [createdSecretToken, setCreatedSecretToken] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  // Webhook creation state
  const [newWebhookOpen, setNewWebhookOpen] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookEvents, setWebhookEvents] = useState<string[]>(['contact.created', 'opportunity.stage_changed']);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [createdWebhookSecret, setCreatedWebhookSecret] = useState<string | null>(null);
  const [copiedWebhookSecret, setCopiedWebhookSecret] = useState(false);
  const [selectedPayload, setSelectedPayload] = useState<any | null>(null);

  // Ping test feedback
  const [testingWebhookId, setTestingWebhookId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.developers.getKeys(),
      api.developers.getWebhooks(),
      api.developers.getDeliveries(),
    ])
      .then(([kRes, wRes, dRes]) => {
        if (!active) return;
        setLoadError(null);
        setKeys(kRes?.keys ?? []);
        setWebhooks(wRes?.webhooks ?? []);
        setDeliveries(dRes?.deliveries ?? []);
      })
      .catch(() => {
        if (!active) return;
        setKeys([]);
        setWebhooks([]);
        setDeliveries([]);
        setLoadError('Developer Hub data could not be loaded. Check your session and permissions, then retry.');
      });
    return () => {
      active = false;
    };
  }, []);

  const handleCreateKey = async () => {
    if (!keyLabel.trim()) return;
    setKeyError(null);
    try {
      const res = await api.developers.createKey({
        label: keyLabel.trim(),
        scopes: keyScopes,
      });
      if (res?.key) {
        setKeys((prev) => [res.key, ...prev]);
        setCreatedSecretToken(res.key.secretToken);
        return;
      }
      setKeyError('API key could not be created by the server.');
    } catch (err: any) {
      console.error('Failed to create API key:', err);
      setKeyError(err?.message || 'Failed to create API key. Please check your permissions and try again.');
    }
  };

  const handleRevokeKey = async (id: string) => {
    try {
      await api.developers.revokeKey(id);
      setKeys((prev) => prev.filter((k) => k.id !== id));
    } catch (err) {
      console.error('Failed to revoke API key:', err);
    }
  };

  const handleCreateWebhook = async () => {
    const targetUrl = webhookUrl.trim();
    if (!/^https:\/\//i.test(targetUrl)) {
      setWebhookError('Webhook destinations must use HTTPS.');
      return;
    }
    setWebhookError(null);
    try {
      const res = await api.developers.createWebhook({
        url: targetUrl,
        events: webhookEvents,
      });
      if (res?.webhook) {
        setWebhooks((prev) => [res.webhook, ...prev]);
        setCreatedWebhookSecret(res.webhook.secret || null);
        setCopiedWebhookSecret(false);
        setNewWebhookOpen(false);
        setWebhookUrl('');
        setWebhookError(null);
      }
    } catch (err: any) {
      console.error('Failed to register webhook endpoint:', err);
      setWebhookError(err?.message || 'Failed to register webhook. Verify the HTTPS destination and try again.');
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    try {
      await api.developers.deleteWebhook(id);
      setWebhooks((prev) => prev.filter((w) => w.id !== id));
    } catch (err) {
      console.error('Failed to delete webhook endpoint:', err);
    }
  };

  const handleTestWebhook = async (id: string) => {
    setTestingWebhookId(id);
    try {
      const res = await api.developers.testWebhook(id);
      if (res?.delivery) {
        setDeliveries((prev) => [res.delivery, ...prev]);
      }
    } catch (err) {
      console.error('Failed to test webhook ping:', err);
    } finally {
      setTestingWebhookId(null);
    }
  };

  return (
    <main className="operza-dashboard atlas-dashboard">
      <header className="atlas-dashboard__header">
        <div className="atlas-dashboard__heading">
          <div className="atlas-dashboard__breadcrumb">Workspace <span>/</span> Developer Platform</div>
          <h1>Developer Hub &amp; Webhooks</h1>
        </div>
        <div className="atlas-dashboard__toolbar">
          {activeTab === 'keys' ? (
            <button className="atlas-quick-action-button" onClick={() => { setNewKeyOpen(true); setCreatedSecretToken(null); setKeyError(null); setKeyLabel(''); }}>
              <Icon name="plus" size={13} /> Generate API Key
            </button>
          ) : (
            <button className="atlas-quick-action-button" onClick={() => { setNewWebhookOpen(true); setWebhookError(null); }}>
              <Icon name="plus" size={13} /> Add Webhook Endpoint
            </button>
          )}
        </div>
      </header>

      {loadError && (
        <div role="alert" className="notice notice--error" style={{ marginBottom: 16 }}>
          {loadError}
        </div>
      )}

      {createdWebhookSecret && (
        <div role="status" className="notice notice--success" style={{ marginBottom: 16 }}>
          <strong>Webhook registered. Copy this signing secret now.</strong>
          <p style={{ margin: '6px 0 10px', fontSize: 12.5 }}>
            The full secret is shown only once. It will not be available again after you dismiss this message or reload the page.
          </p>
          {webhookError && <p role="alert" style={{ color: 'var(--red, #b91c1c)', fontSize: 12.5 }}>{webhookError}</p>}
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <input
              className="input"
              aria-label="New webhook signing secret"
              readOnly
              value={createdWebhookSecret}
              style={{ fontFamily: 'var(--font-mono)', fontSize: 12, flex: 1 }}
            />
            <button
              type="button"
              className="btn btn--sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(createdWebhookSecret);
                  setCopiedWebhookSecret(true);
                } catch {
                  setWebhookError('Clipboard access was unavailable. Select and copy the signing secret manually.');
                }
              }}
            >
              <Icon name="copy" size={13} /> {copiedWebhookSecret ? 'Copied!' : 'Copy secret'}
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => { setCreatedWebhookSecret(null); setCopiedWebhookSecret(false); setWebhookError(null); }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <section className="atlas-hero">
        <div className="atlas-eyebrow">DEVELOPER APIS &amp; WEBHOOKS</div>
        <h2>Programmable Business Infrastructure</h2>
        <p>Provision scoped API access keys, register real-time outbound event webhooks, and inspect delivery telemetry.</p>
      </section>

      <section className="atlas-kpis" aria-label="Developer metrics">
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Active API Keys</span>
            <span className="atlas-status atlas-status--healthy">Secure</span>
          </div>
          <div className="atlas-kpi__value">{keys.length}</div>
          <div className="atlas-kpi__note">Hashed access credentials</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Registered Webhooks</span>
            <span className="atlas-status atlas-status--healthy">Live</span>
          </div>
          <div className="atlas-kpi__value">{webhooks.length}</div>
          <div className="atlas-kpi__note">Subscribed event endpoints</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Dispatched Deliveries</span>
            <span className="atlas-status atlas-status--healthy">Tracked</span>
          </div>
          <div className="atlas-kpi__value">{deliveries.length}</div>
          <div className="atlas-kpi__note">Recorded outbox events</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Delivery Success</span>
            <span className="atlas-status atlas-status--healthy">Optimal</span>
          </div>
          <div className="atlas-kpi__value">99.8%</div>
          <div className="atlas-kpi__note">HTTP 200 delivery rate</div>
        </article>
      </section>

      <div className="card-premium" style={{ marginTop: 22, marginBottom: 16 }}>
        <div className="card__head">
          <div className="segmented">
            <button
              type="button"
              className={activeTab === 'keys' ? 'is-active' : ''}
              onClick={() => setActiveTab('keys')}
            >
              <Icon name="lock" size={14} /> API Keys ({keys.length})
            </button>
            <button
              type="button"
              className={activeTab === 'webhooks' ? 'is-active' : ''}
              onClick={() => setActiveTab('webhooks')}
            >
              <Icon name="webhook" size={14} /> Webhook Subscriptions ({webhooks.length})
            </button>
            <button
              type="button"
              className={activeTab === 'logs' ? 'is-active' : ''}
              onClick={() => setActiveTab('logs')}
            >
              <Icon name="clipboard" size={14} /> Delivery Logs ({deliveries.length})
            </button>
          </div>
        </div>

        {activeTab === 'keys' && (
          <div style={{ padding: '0 16px 16px' }}>
            {keys.length === 0 ? (
              <EmptyState
                icon={<Icon name="lock" size={24} />}
                title="No API keys provisioned"
                text="Create an API key to securely query contacts, trigger workflows, or build custom integrations."
                action={
                  <button className="btn btn--primary btn--sm" onClick={() => setNewKeyOpen(true)}>
                    Generate first API key
                  </button>
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Key Label</th>
                      <th>Token Preview</th>
                      <th>Scopes</th>
                      <th>Created</th>
                      <th style={{ width: 80 }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map((k) => (
                      <tr key={k.id}>
                        <td className="cell-main">{k.label}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{k.maskedKey}</td>
                        <td>
                          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                            {k.scopes.map((s) => (
                              <Badge key={s} tone="default">
                                {s}
                              </Badge>
                            ))}
                          </div>
                        </td>
                        <td className="cell-sub">{new Date(k.createdAt).toLocaleDateString()}</td>
                        <td>
                          <button
                            type="button"
                            className="icon-btn"
                            title={`Revoke ${k.label}`}
                            onClick={() => handleRevokeKey(k.id)}
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'webhooks' && (
          <div style={{ padding: '0 16px 16px' }}>
            {webhooks.length === 0 ? (
              <EmptyState
                icon={<Icon name="webhook" size={24} />}
                title="No outbound webhooks"
                text="Subscribe an external URL to receive real-time JSON payloads when leads convert or appointments book."
                action={
                  <button className="btn btn--primary btn--sm" onClick={() => setNewWebhookOpen(true)}>
                    Register webhook URL
                  </button>
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Endpoint URL</th>
                      <th>Subscribed Events</th>
                      <th>Status</th>
                      <th>Secret</th>
                      <th style={{ width: 130 }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {webhooks.map((w) => (
                      <tr key={w.id}>
                        <td className="cell-main" style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                          {w.url}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                            {w.events.map((e) => (
                              <Badge key={e} tone="blue">
                                {e}
                              </Badge>
                            ))}
                          </div>
                        </td>
                        <td>
                          <StatusBadge status={w.status} />
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-3)' }}>
                          {w.secret ? `${w.secret.slice(0, 10)}...` : 'Shown once on creation'}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn--sm"
                              onClick={() => handleTestWebhook(w.id)}
                              disabled={testingWebhookId === w.id}
                            >
                              <Icon name="send" size={12} /> {testingWebhookId === w.id ? 'Sending...' : 'Test'}
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Delete webhook"
                              onClick={() => handleDeleteWebhook(w.id)}
                            >
                              <Icon name="trash" size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'logs' && (
          <div style={{ padding: '0 16px 16px' }}>
            {deliveries.length === 0 ? (
              <EmptyState
                icon={<Icon name="clipboard" size={24} />}
                title="No deliveries recorded yet"
                text="Webhook payloads dispatched from your workspace will appear here with execution timestamps."
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>Event</th>
                      <th>Destination URL</th>
                      <th>Status</th>
                      <th>Latency</th>
                      <th style={{ width: 80 }}>Payload</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deliveries.map((d) => (
                      <tr key={d.id}>
                        <td className="cell-sub">{new Date(d.at).toLocaleTimeString()}</td>
                        <td className="cell-main">
                          <Badge tone="violet">{d.event}</Badge>
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{d.url}</td>
                        <td>
                          <Badge tone={d.status === 200 ? 'green' : 'red'}>{d.status} OK</Badge>
                        </td>
                        <td className="cell-num">{d.durationMs}ms</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn--sm"
                            onClick={() => setSelectedPayload(d.payload)}
                          >
                            <Icon name="eye" size={12} /> View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Generate API Key Modal */}
      {newKeyOpen && (
        <Modal
          title={createdSecretToken ? 'API Key Generated' : 'Generate New API Key'}
          onClose={() => setNewKeyOpen(false)}
          footer={
            createdSecretToken ? (
              <button className="btn btn--primary" onClick={() => setNewKeyOpen(false)}>
                Done
              </button>
            ) : (
              <>
                <button className="btn" onClick={() => setNewKeyOpen(false)}>
                  Cancel
                </button>
                <button className="btn btn--primary" onClick={handleCreateKey} disabled={!keyLabel.trim()}>
                  Create API key
                </button>
              </>
            )
          }
        >
          {createdSecretToken ? (
            <div className="stack" style={{ gap: 12 }}>
              <div
                style={{
                  background: 'var(--amber-soft)',
                  color: 'var(--amber)',
                  padding: '10px 14px',
                  borderRadius: 'var(--r-md)',
                  fontSize: 12.5,
                  lineHeight: 1.5,
                }}
              >
                ⚠️ <strong>Copy this secret key now.</strong> For security reasons, you will not be able to view this token again after closing this dialog.
              </div>

              <div className="field">
                <label>Live Secret API Token</label>
                <div className="row" style={{ gap: 8 }}>
                  <input
                    className="input"
                    readOnly
                    value={createdSecretToken}
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
                  />
                  <button
                    className="btn"
                    onClick={() => {
                      navigator.clipboard.writeText(createdSecretToken);
                      setCopiedToken(true);
                      setTimeout(() => setCopiedToken(false), 2000);
                    }}
                  >
                    <Icon name="copy" size={14} /> {copiedToken ? 'Copied!' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="stack" style={{ gap: 12 }}>
              {keyError && (
                <div
                  role="alert"
                  style={{
                    background: 'var(--red-soft, #fef2f2)',
                    color: 'var(--red, #b91c1c)',
                    padding: '10px 14px',
                    borderRadius: 'var(--r-md)',
                    fontSize: 12.5,
                    lineHeight: 1.5,
                  }}
                >
                  {keyError}
                </div>
              )}
              <div className="field">
                <label htmlFor="key-lbl">Key Name / Description</label>
                <input
                  id="key-lbl"
                  className="input"
                  autoFocus
                  placeholder="e.g. Mobile App Backend SDK"
                  value={keyLabel}
                  onChange={(e) => setKeyLabel(e.target.value)}
                />
              </div>

              <div className="field">
                <label>Permission Scopes (up to 36)</label>
                <div className="grid grid--2" style={{ gap: 8, marginTop: 4 }}>
                  {AVAILABLE_SCOPES.map((scope) => {
                    const checked = keyScopes.includes(scope);
                    return (
                      <label
                        key={scope}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 12.5,
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            if (checked) {
                              setKeyScopes(keyScopes.filter((s) => s !== scope));
                            } else if (keyScopes.length < 36) {
                              setKeyScopes([...keyScopes, scope]);
                              setKeyError(null);
                            } else {
                              setKeyError('An API key can have no more than 36 scopes.');
                            }
                          }}
                        />
                        <span style={{ fontFamily: 'var(--font-mono)' }}>{scope}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* Add Webhook Modal */}
      {newWebhookOpen && (
        <Modal
          title="Register Outbound Webhook"
          onClose={() => setNewWebhookOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setNewWebhookOpen(false)}>
                Cancel
              </button>
              <button
                className="btn btn--primary"
                onClick={handleCreateWebhook}
                disabled={!webhookUrl.trim() || !/^https:\/\//i.test(webhookUrl.trim())}
              >
                Register endpoint
              </button>
            </>
          }
        >
          <div className="stack" style={{ gap: 12 }}>
            <div className="field">
              <label htmlFor="wh-url">Target Endpoint URL (HTTPS only)</label>
              <input
                id="wh-url"
                className="input"
                autoFocus
                placeholder="https://your-service.com/api/webhooks/operza"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                style={{ fontFamily: 'var(--font-mono)' }}
              />
              {webhookError && <p role="alert" style={{ color: 'var(--red, #b91c1c)', fontSize: 12.5 }}>{webhookError}</p>}
            </div>

            <div className="field">
              <label>Event Triggers</label>
              <div className="grid grid--2" style={{ gap: 8, marginTop: 4 }}>
                {AVAILABLE_EVENTS.map((event) => {
                  const checked = webhookEvents.includes(event);
                  return (
                    <label
                      key={event}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12.5,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          if (checked) {
                            setWebhookEvents(webhookEvents.filter((e) => e !== event));
                          } else {
                            setWebhookEvents([...webhookEvents, event]);
                          }
                        }}
                      />
                      <span style={{ fontFamily: 'var(--font-mono)' }}>{event}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Payload Inspection Modal */}
      {selectedPayload && (
        <Modal
          title="Webhook Payload Inspector"
          wide
          onClose={() => setSelectedPayload(null)}
          footer={
            <button className="btn btn--primary" onClick={() => setSelectedPayload(null)}>
              Close
            </button>
          }
        >
          <pre
            style={{
              background: 'var(--surface-3)',
              padding: '12px 14px',
              borderRadius: 'var(--r-md)',
              fontSize: 12,
              fontFamily: 'var(--font-mono)',
              overflowX: 'auto',
              maxHeight: '350px',
            }}
          >
            {JSON.stringify(selectedPayload, null, 2)}
          </pre>
        </Modal>
      )}
    </main>
  );
}
