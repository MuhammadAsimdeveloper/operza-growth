import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { Badge, StatusBadge } from '../components/ui';
import { api, request } from '../lib/api';

interface BrandingConfig {
  platformName: string;
  subdomain: string;
  customDomain: string;
  cnameTarget: string;
  isDomainVerified: boolean;
  sslActive: boolean;
  logoUrl: string;
  faviconUrl: string;
  primaryColor: string;
  accentColor: string;
  supportEmail: string;
  senderName: string;
  senderEmail: string;
  isDkimVerified: boolean;
  portalWelcomeHeading: string;
  portalWelcomeSubhead: string;
}

export default function Branding() {
  const [branding, setBranding] = useState<BrandingConfig>({
    platformName: 'Operza Agency OS',
    subdomain: 'agency-alpha',
    customDomain: 'portal.alpha-growth.io',
    cnameTarget: 'cname.operza.io',
    isDomainVerified: false,
    sslActive: false,
    logoUrl: '',
    faviconUrl: '',
    primaryColor: '#4f46e5',
    accentColor: '#6366f1',
    supportEmail: 'support@operza.io',
    senderName: 'Alpha Growth Operations',
    senderEmail: 'hello@alpha-growth.io',
    isDkimVerified: false,
    portalWelcomeHeading: 'Client Portal · Welcome',
    portalWelcomeSubhead: 'Manage your projects, live pipeline, invoices, and appointments.',
  });

  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [verifyingDomain, setVerifyingDomain] = useState(false);
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [emailAuthDomain, setEmailAuthDomain] = useState('');
  const [emailAuthRecordsJson, setEmailAuthRecordsJson] = useState('[\\n  { "type": "TXT", "host": "@", "value": "paste the SPF TXT value from your email provider" },\\n  { "type": "CNAME", "host": "s1._domainkey", "value": "paste the DKIM CNAME target from your email provider" }\\n]');
  const [emailAuthNotice, setEmailAuthNotice] = useState('');
  const [emailAuthError, setEmailAuthError] = useState('');
  const [emailAuthBusy, setEmailAuthBusy] = useState(false);

  const emailAuthQuery = useQuery<{ domains?: any[] }>({
    queryKey: ['email-domains'],
    queryFn: () => request('/api/email-domains'),
    staleTime: 30_000
  });

  const { data: domainRecords } = useQuery({
    queryKey: ['custom-domains'],
    queryFn: async () => {
      const res = await fetch('/api/domains', { credentials: 'include' });
      if (!res.ok) return { domains: [] };
      return res.json();
    },
    staleTime: 30_000,
  });

  useEffect(() => {
    let active = true;
    api.branding.get().then((res) => {
      if (!active || !res?.branding) return;
      setBranding((prev) => ({ ...prev, ...res.branding }));
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api.branding.update(branding);
      if (res?.branding) setBranding(res.branding);
      setSavedBanner(true);
      setTimeout(() => setSavedBanner(false), 3000);
    } catch (err) {
      console.error('Failed to save branding:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyDomain = async () => {
    setVerifyingDomain(true);
    try {
      const res = await api.branding.verifyDomain(branding.customDomain);
      if (res?.branding) setBranding(res.branding);
    } catch (err) {
      console.error('Domain verification failed:', err);
    } finally {
      setVerifyingDomain(false);
    }
  };

  const saveEmailAuthRequirements = async () => {
    setEmailAuthBusy(true);
    setEmailAuthError('');
    setEmailAuthNotice('');
    try {
      const requiredRecords = JSON.parse(emailAuthRecordsJson);
      if (!Array.isArray(requiredRecords)) throw new Error('DNS records must be a JSON array.');
      await request('/api/email-domains', {
        method: 'POST',
        body: JSON.stringify({ domain: emailAuthDomain, requiredRecords })
      });
      await emailAuthQuery.refetch();
      setEmailAuthNotice('Required DNS records saved. Add these exact values at your DNS host, then run verification.');
    } catch (error) {
      setEmailAuthError(error instanceof SyntaxError ? 'DNS record JSON is invalid.' : error instanceof Error ? error.message : 'Could not save email DNS records.');
    } finally {
      setEmailAuthBusy(false);
    }
  };

  const verifyEmailAuthRequirements = async (domainId: string) => {
    setEmailAuthBusy(true);
    setEmailAuthError('');
    setEmailAuthNotice('');
    try {
      const result = await request<any>('/api/email-domains/' + encodeURIComponent(domainId) + '/verify', {
        method: 'POST',
        body: '{}'
      });
      await emailAuthQuery.refetch();
      setEmailAuthNotice(result.message || (result.verified ? 'Email DNS verified.' : 'DNS records are not all verified yet.'));
    } catch (error) {
      setEmailAuthError(error instanceof Error ? error.message : 'Email DNS verification failed.');
    } finally {
      setEmailAuthBusy(false);
    }
  };

  const handleVerifyEmail = async () => {
    setVerifyingEmail(true);
    try {
      const res = await api.branding.verifyEmail();
      if (res?.branding) setBranding(res.branding);
    } catch (err) {
      console.error('Email verification failed:', err);
    } finally {
      setVerifyingEmail(false);
    }
  };

  return (
    <main className="operza-dashboard atlas-dashboard">
      <header className="atlas-dashboard__header">
        <div className="atlas-dashboard__heading">
          <div className="atlas-dashboard__breadcrumb">Workspace <span>/</span> Agency &amp; White-Label</div>
          <h1>Custom Branding &amp; White-Label</h1>
        </div>
        <div className="atlas-dashboard__toolbar">
          <button className="atlas-quick-action-button" onClick={handleSave} disabled={saving}>
            <Icon name="check" size={13} /> {saving ? 'Saving...' : 'Save Branding'}
          </button>
        </div>
      </header>

      <section className="atlas-hero">
        <div className="atlas-eyebrow">WHITE-LABEL AGENCY OS</div>
        <h2>Enterprise Brand Isolation &amp; Domains</h2>
        <p>Configure custom CNAME domains, DNS DKIM authentication, primary palette theming, and portal welcome screens.</p>
      </section>

      <section className="atlas-kpis" aria-label="Branding metrics">
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Custom Domain</span>
            <span className={`atlas-status atlas-status--${branding.isDomainVerified ? 'healthy' : 'review'}`}>
              {branding.isDomainVerified ? 'Verified' : 'Pending'}
            </span>
          </div>
          <div className="atlas-kpi__value">{branding.isDomainVerified ? 'Active' : 'DNS Pending'}</div>
          <div className="atlas-kpi__note">
            {branding.sslActive ? 'SSL certificate active' : 'Awaiting CNAME check'}
            {Array.isArray(domainRecords?.domains) ? ` · ${domainRecords.domains.length} DNS-tracked` : ''}
          </div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Sender Identity</span>
            <span className={`atlas-status atlas-status--${branding.isDkimVerified ? 'healthy' : 'review'}`}>
              {branding.isDkimVerified ? 'Authenticated' : 'Unverified'}
            </span>
          </div>
          <div className="atlas-kpi__value">{branding.isDkimVerified ? 'DKIM Signed' : 'Pending'}</div>
          <div className="atlas-kpi__note">{branding.senderEmail}</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Primary Palette</span>
            <span className="atlas-status atlas-status--healthy">Custom</span>
          </div>
          <div className="atlas-kpi__value">{branding.primaryColor.toUpperCase()}</div>
          <div className="atlas-kpi__note">Theme accent &amp; buttons</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Portal Hostname</span>
            <span className="atlas-status atlas-status--healthy">Live</span>
          </div>
          <div className="atlas-kpi__value">{branding.subdomain}</div>
          <div className="atlas-kpi__note">{branding.customDomain || `${branding.subdomain}.operza.io`}</div>
        </article>
      </section>

      {savedBanner && (
        <div
          style={{
            background: 'var(--green-soft)',
            color: 'var(--green)',
            padding: '10px 14px',
            borderRadius: 'var(--r-md)',
            fontSize: 13,
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Icon name="check" size={16} /> White-label branding and custom domain settings updated successfully.
        </div>
      )}

      <section className="card" style={{ marginBottom: 18, padding: 18 }}>
        <div className="card__head">
          <div>
            <strong>Email authentication &amp; deliverability</strong>
            <div className="cell-sub">Verify the DNS records supplied by your actual email provider. A DNS match does not guarantee inbox placement.</div>
          </div>
          <Badge />
        </div>
        <div className="form-grid" style={{ marginTop: 14 }}>
          <label className="field">
            <span>Sending domain</span>
            <input className="input" value={emailAuthDomain} onChange={(event) => setEmailAuthDomain(event.target.value)} placeholder="mail.example.com" />
          </label>
          <label className="field">
            <span>Required TXT / CNAME records (JSON)</span>
            <textarea className="textarea" rows={6} value={emailAuthRecordsJson} onChange={(event) => setEmailAuthRecordsJson(event.target.value)} />
          </label>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
          <button className="btn btn--secondary" type="button" disabled={emailAuthBusy || !emailAuthDomain.trim()} onClick={() => void saveEmailAuthRequirements()}>
            {emailAuthBusy ? 'Saving…' : 'Save DNS requirements'}
          </button>
        </div>
        {emailAuthError && <div className="callout callout--danger" role="alert" style={{ marginTop: 10 }}>{emailAuthError}</div>}
        {emailAuthNotice && <div className="callout callout--info" role="status" style={{ marginTop: 10 }}>{emailAuthNotice}</div>}
        <div className="stack" style={{ gap: 10, marginTop: 14 }}>
          {(emailAuthQuery.data?.domains || []).map((domain: any) => (
            <div className="card" key={domain.id} style={{ padding: 12 }}>
              <div className="row row--between">
                <strong>{domain.domain}</strong>
                <StatusBadge status={domain.status === 'verified' ? 'active' : domain.status === 'failed' ? 'error' : 'pending'} />
              </div>
              <div className="cell-sub">{domain.provider} · {domain.last_checked_at ? 'Last checked ' + new Date(domain.last_checked_at).toLocaleString() : 'Not checked yet'}</div>
              <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                {(Array.isArray(domain.observed_records) ? domain.observed_records : []).map((record: any) => (
                  <div key={record.type + ':' + record.host} className="row row--between">
                    <span className="cell-sub">{record.type} · {record.host}</span>
                    <StatusBadge status={record.matched ? 'active' : 'error'} />
                  </div>
                ))}
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                <button className="btn btn--secondary btn--sm" type="button" disabled={emailAuthBusy} onClick={() => void verifyEmailAuthRequirements(domain.id)}>Verify DNS</button>
              </div>
            </div>
          ))}
          {emailAuthQuery.isLoading && <div className="cell-sub">Loading email domains…</div>}
          {!emailAuthQuery.isLoading && !(emailAuthQuery.data?.domains || []).length && <div className="cell-sub">No email sending domains configured for this workspace.</div>}
        </div>
      </section>

      <div className="grid grid--2" style={{ gap: 18, alignItems: 'start' }}>
        {/* Left Column: Domain & Identity */}
        <div className="stack" style={{ gap: 16 }}>
          {/* Custom Domain Card */}
          <div className="card">
            <div className="card__head">
              <div>
                <strong style={{ fontSize: 14 }}>Custom Domain & SSL</strong>
                <div className="cell-sub">Host your agency workspace and client portal on your own domain</div>
              </div>
              <StatusBadge status={branding.isDomainVerified ? 'active' : 'pending'} />
            </div>

            <div style={{ padding: '0 16px 16px' }} className="stack">
              <div className="field">
                <label htmlFor="custom-dom">Custom CNAME Domain</label>
                <input
                  id="custom-dom"
                  className="input"
                  style={{ fontFamily: 'var(--font-mono)' }}
                  placeholder="e.g. portal.myagency.com"
                  value={branding.customDomain}
                  onChange={(e) => setBranding({ ...branding, customDomain: e.target.value })}
                />
              </div>

              <div
                style={{
                  background: 'var(--surface-2)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--r-md)',
                  padding: '10px 12px',
                  fontSize: 12,
                }}
              >
                <div style={{ fontWeight: 600, color: 'var(--text-2)', marginBottom: 4 }}>DNS Setup Instructions:</div>
                <div className="cell-sub" style={{ lineHeight: 1.5 }}>
                  Add a <strong>CNAME</strong> record in your DNS provider (Cloudflare, GoDaddy, Namecheap):
                  <div style={{ fontFamily: 'var(--font-mono)', marginTop: 4, background: 'var(--surface)', padding: '4px 8px', borderRadius: 4 }}>
                    CNAME {branding.customDomain || 'portal'} → {branding.cnameTarget}
                  </div>
                </div>
              </div>

              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={handleVerifyDomain}
                  disabled={verifyingDomain || !branding.customDomain}
                >
                  <Icon name="refresh" size={13} /> {verifyingDomain ? 'Checking DNS...' : 'Verify DNS & SSL'}
                </button>
              </div>
            </div>
          </div>

          {/* Email Sender Identity */}
          <div className="card">
            <div className="card__head">
              <div>
                <strong style={{ fontSize: 14 }}>Email Sender Identity</strong>
                <div className="cell-sub">DKIM & SPF reputation settings for outbound communications</div>
              </div>
              <Badge tone={branding.isDkimVerified ? 'green' : 'amber'} dot>
                {branding.isDkimVerified ? 'DKIM Verified' : 'Unverified'}
              </Badge>
            </div>

            <div style={{ padding: '0 16px 16px' }} className="stack">
              <div className="grid grid--2">
                <div className="field">
                  <label htmlFor="snd-name">From Name</label>
                  <input
                    id="snd-name"
                    className="input"
                    value={branding.senderName}
                    onChange={(e) => setBranding({ ...branding, senderName: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="snd-email">From Email Address</label>
                  <input
                    id="snd-email"
                    className="input"
                    value={branding.senderEmail}
                    onChange={(e) => setBranding({ ...branding, senderEmail: e.target.value })}
                  />
                </div>
              </div>

              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={handleVerifyEmail}
                  disabled={verifyingEmail}
                >
                  <Icon name="check" size={13} /> {verifyingEmail ? 'Authenticating...' : 'Authenticate SPF / DKIM'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Platform Aesthetics & Live Preview */}
        <div className="stack" style={{ gap: 16 }}>
          <div className="card">
            <div className="card__head">
              <div>
                <strong style={{ fontSize: 14 }}>Brand Styling & Colors</strong>
                <div className="cell-sub">Visual theme applied across client portals, proposals, and invoices</div>
              </div>
            </div>

            <div style={{ padding: '0 16px 16px' }} className="stack">
              <div className="field">
                <label htmlFor="plt-name">Platform Brand Name</label>
                <input
                  id="plt-name"
                  className="input"
                  value={branding.platformName}
                  onChange={(e) => setBranding({ ...branding, platformName: e.target.value })}
                />
              </div>

              <div className="grid grid--2">
                <div className="field">
                  <label htmlFor="col-pri">Primary Color</label>
                  <div className="row" style={{ gap: 8 }}>
                    <input
                      id="col-pri"
                      type="color"
                      value={branding.primaryColor}
                      onChange={(e) => setBranding({ ...branding, primaryColor: e.target.value })}
                      style={{ width: 36, height: 34, padding: 0, border: 'none', cursor: 'pointer', borderRadius: 4 }}
                    />
                    <input
                      className="input"
                      value={branding.primaryColor}
                      onChange={(e) => setBranding({ ...branding, primaryColor: e.target.value })}
                      style={{ fontFamily: 'var(--font-mono)' }}
                    />
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="col-acc">Accent Glow Color</label>
                  <div className="row" style={{ gap: 8 }}>
                    <input
                      id="col-acc"
                      type="color"
                      value={branding.accentColor}
                      onChange={(e) => setBranding({ ...branding, accentColor: e.target.value })}
                      style={{ width: 36, height: 34, padding: 0, border: 'none', cursor: 'pointer', borderRadius: 4 }}
                    />
                    <input
                      className="input"
                      value={branding.accentColor}
                      onChange={(e) => setBranding({ ...branding, accentColor: e.target.value })}
                      style={{ fontFamily: 'var(--font-mono)' }}
                    />
                  </div>
                </div>
              </div>

              <div className="field">
                <label htmlFor="wel-heading">Client Portal Welcome Heading</label>
                <input
                  id="wel-heading"
                  className="input"
                  value={branding.portalWelcomeHeading}
                  onChange={(e) => setBranding({ ...branding, portalWelcomeHeading: e.target.value })}
                />
              </div>

              <div className="field">
                <label htmlFor="wel-subhead">Client Portal Welcome Subhead</label>
                <input
                  id="wel-subhead"
                  className="input"
                  value={branding.portalWelcomeSubhead}
                  onChange={(e) => setBranding({ ...branding, portalWelcomeSubhead: e.target.value })}
                />
              </div>
            </div>
          </div>

          {/* Live Preview Card */}
          <div className="card">
            <div className="card__head">
              <div>
                <strong style={{ fontSize: 13.5 }}>Client Portal White-Label Preview</strong>
                <div className="cell-sub">Live simulation of your client&apos;s experience</div>
              </div>
              <Badge tone="blue">White-Label Active</Badge>
            </div>

            <div
              style={{
                margin: '0 16px 16px',
                border: '1px solid var(--line)',
                borderRadius: 'var(--r-lg)',
                overflow: 'hidden',
                background: 'var(--surface-2)',
              }}
            >
              <div
                style={{
                  background: 'var(--surface)',
                  padding: '10px 16px',
                  borderBottom: '1px solid var(--line)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <div
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 6,
                    background: branding.primaryColor,
                    color: '#fff',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  {branding.platformName.slice(0, 2).toUpperCase()}
                </div>
                <strong style={{ fontSize: 12.5 }}>{branding.platformName}</strong>
                <span className="spacer" />
                <span style={{ fontSize: 11, color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
                  {branding.customDomain || `${branding.subdomain}.operza.io`}
                </span>
              </div>

              <div style={{ padding: '28px 20px', textAlign: 'center' }}>
                <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: 'var(--text)' }}>
                  {branding.portalWelcomeHeading}
                </h3>
                <p style={{ fontSize: 12.5, color: 'var(--text-2)', maxWidth: 360, margin: '8px auto 16px' }}>
                  {branding.portalWelcomeSubhead}
                </p>
                <button
                  type="button"
                  style={{
                    background: branding.primaryColor,
                    color: '#fff',
                    border: 'none',
                    padding: '8px 16px',
                    borderRadius: 'var(--r-md)',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Access Client Dashboard
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
