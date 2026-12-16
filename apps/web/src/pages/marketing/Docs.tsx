import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SEO } from '../../components/SEO';
import { buildBreadcrumbSchema } from '../../lib/schema';
import { trackEvent } from '../../lib/analytics';

export default function Docs() {
  const [activeSection, setActiveSection] = useState<'overview' | 'api' | 'webhooks' | 'rls' | 'docker'>('overview');

  const jsonLd = [
    buildBreadcrumbSchema([
      { name: 'Home', url: '/' },
      { name: 'Documentation', url: '/docs' },
    ]),
  ];

  return (
    <>
      <SEO
        title="Developer Documentation & Enterprise Architecture"
        description="Comprehensive technical documentation for Operza: REST API endpoints, webhook handling, PostgreSQL Row-Level Security, BullMQ job queues, and Docker container deployment."
        canonical="/docs"
        keywords={[
          'Operza documentation',
          'multi-tenant CRM architecture',
          'self-hosted marketing automation software',
          'agency CRM API',
        ]}
        jsonLd={jsonLd}
      />

      <div className="docs-page-header">
        <div className="docs-container">
          <div className="docs-breadcrumbs">
            <Link to="/" className="docs-breadcrumb-link">Home</Link>
            <span>/</span>
            <span className="docs-breadcrumb-current">Documentation</span>
          </div>

          <h1 className="docs-title">Operza Developer &amp; Architecture Docs</h1>
          <p className="docs-lead">
            Technical references, API specifications, and infrastructure deployment guides for engineers
            and technical operations directors.
          </p>
        </div>
      </div>

      <section className="docs-section">
        <div className="docs-container">
          <div className="docs-layout">
            {/* Docs Sidebar Nav */}
            <aside className="docs-sidebar">
              <div className="docs-nav-group">
                <div className="docs-nav-heading">Getting Started</div>
                <button
                  type="button"
                  className={`docs-nav-link ${activeSection === 'overview' ? 'is-active' : ''}`}
                  onClick={() => { setActiveSection('overview'); trackEvent('doc_view', { section: 'overview' }); }}
                >
                  Architecture Overview
                </button>
                <button
                  type="button"
                  className={`docs-nav-link ${activeSection === 'docker' ? 'is-active' : ''}`}
                  onClick={() => { setActiveSection('docker'); trackEvent('doc_view', { section: 'docker' }); }}
                >
                  Docker Deployment
                </button>
              </div>

              <div className="docs-nav-group">
                <div className="docs-nav-heading">APIs &amp; Integration</div>
                <button
                  type="button"
                  className={`docs-nav-link ${activeSection === 'api' ? 'is-active' : ''}`}
                  onClick={() => { setActiveSection('api'); trackEvent('doc_view', { section: 'api' }); }}
                >
                  REST API Endpoints
                </button>
                <button
                  type="button"
                  className={`docs-nav-link ${activeSection === 'webhooks' ? 'is-active' : ''}`}
                  onClick={() => { setActiveSection('webhooks'); trackEvent('doc_view', { section: 'webhooks' }); }}
                >
                  Webhooks &amp; Events
                </button>
              </div>

              <div className="docs-nav-group">
                <div className="docs-nav-heading">Security &amp; Multi-Tenancy</div>
                <button
                  type="button"
                  className={`docs-nav-link ${activeSection === 'rls' ? 'is-active' : ''}`}
                  onClick={() => { setActiveSection('rls'); trackEvent('doc_view', { section: 'rls' }); }}
                >
                  PostgreSQL RLS Policies
                </button>
              </div>
            </aside>

            {/* Docs Content Body */}
            <div className="docs-content">
              {activeSection === 'overview' && (
                <div>
                  <h2 className="docs-heading">System Architecture Overview</h2>
                  <p className="docs-paragraph">
                    Operza is engineered as a decoupled full-stack platform utilizing a high-performance
                    Node.js ESM backend, a React 19 frontend compiled via Vite, and a PostgreSQL relational database.
                  </p>
                  <div className="docs-code">
                    <div style={{ color: '#818cf8', marginBottom: 4 }}># High-Level Architecture Topology</div>
                    [Web Client: React 19 / Vite] ← WebSocket / REST → [Node.js Unified API Server: Port 4000]<br />
                    &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;├── [PostgreSQL 16: Strict RLS Isolation]<br />
                    &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;└── [BullMQ Redis Queue: Async Workflows]
                  </div>

                  <h3 className="docs-subheading">Core Workspace Subsystems</h3>
                  <ul className="docs-list">
                    <li><strong>Agency CRM:</strong> Contacts, pipelines, opportunities, smart lists, and notes.</li>
                    <li><strong>Workflow Engine:</strong> Graph walker traversing cubic bezier connections with event triggers.</li>
                    <li><strong>Funnel Engine:</strong> Modular WYSIWYG element serializer with order bump math.</li>
                    <li><strong>Omnichannel Bus:</strong> Unified Twilio, WhatsApp, Meta, and transactional email streams.</li>
                    <li><strong>Client Portal:</strong> HTML canvas e-signature agreements and Stripe invoice pay.</li>
                  </ul>
                </div>
              )}

              {activeSection === 'docker' && (
                <div>
                  <h2 className="docs-heading">Docker &amp; Self-Hosted Deployment</h2>
                  <p className="docs-paragraph">
                    Operza can be packaged and run across any standard container runtime with zero external dependencies.
                  </p>
                  <div className="docs-code">
                    <span style={{ color: '#94a3b8' }}># Clone the repository</span><br />
                    git clone https://github.com/MuhammadAsimdeveloper/operza-growth.git<br />
                    cd operza-growth<br /><br />
                    <span style={{ color: '#94a3b8' }}># Boot the entire stack with Docker Compose</span><br />
                    docker compose up -d<br /><br />
                    <span style={{ color: '#34d399' }}># Operza will be available at http://localhost:5173</span>
                  </div>
                  <h3 className="docs-subheading">Environment Configuration</h3>
                  <p className="docs-paragraph">
                    Required environment variables include <code>DATABASE_URL</code> (PostgreSQL connection string)
                    and <code>REDIS_URL</code> (for BullMQ queue persistence).
                  </p>
                </div>
              )}

              {activeSection === 'api' && (
                <div>
                  <h2 className="docs-heading">REST API Endpoints</h2>
                  <p className="docs-paragraph">
                    All agency resources are accessible via authenticated REST endpoints requiring standard Bearer tokens
                    or session cookies.
                  </p>
                  <div className="docs-endpoint">
                    <span className="docs-badge docs-badge--get">GET</span>
                    <code>/api/crm/contacts</code>
                    <span className="docs-endpoint-description">List and search workspace contacts</span>
                  </div>
                  <div className="docs-endpoint">
                    <span className="docs-badge docs-badge--post">POST</span>
                    <code>/api/crm/contacts</code>
                    <span className="docs-endpoint-description">Create a new contact record</span>
                  </div>
                  <div className="docs-endpoint">
                    <span className="docs-badge docs-badge--post">POST</span>
                    <code>/api/workflows/:id/run</code>
                    <span className="docs-endpoint-description">Trigger on-demand workflow execution</span>
                  </div>
                  <div className="docs-endpoint">
                    <span className="docs-badge docs-badge--get">GET</span>
                    <code>/api/dashboard/stats</code>
                    <span className="docs-endpoint-description">Fetch real-time pipeline and revenue metrics</span>
                  </div>
                </div>
              )}

              {activeSection === 'webhooks' && (
                <div>
                  <h2 className="docs-heading">Webhooks &amp; Ingress Protection</h2>
                  <p className="docs-paragraph">
                    Operza provides hardened ingress handlers with cryptographic signature validation and replay attack prevention.
                  </p>
                  <ul className="docs-list">
                    <li><strong>Stripe Ingress:</strong> <code>/api/webhooks/stripe</code> verifies event signatures and prevents duplicate payment executions.</li>
                    <li><strong>Twilio Telephony:</strong> <code>/api/webhooks/twilio</code> parses inbound SMS and IVR voice events.</li>
                    <li><strong>WhatsApp Cloud API:</strong> <code>/api/webhooks/whatsapp</code> handles challenge handshakes and message ingestion.</li>
                  </ul>
                </div>
              )}

              {activeSection === 'rls' && (
                <div>
                  <h2 className="docs-heading">PostgreSQL Row-Level Security</h2>
                  <p className="docs-paragraph">
                    Operza avoids application-level tenancy filtering which is prone to omission bugs.
                    Instead, every table (<code>contacts</code>, <code>opportunities</code>, <code>invoices</code>, <code>workflows</code>)
                    is protected with strict RLS policies:
                  </p>
                  <div className="docs-code">
                    <span style={{ color: '#818cf8' }}>CREATE POLICY</span> agency_isolation_policy <span style={{ color: '#818cf8' }}>ON</span> contacts<br />
                    &nbsp;&nbsp;<span style={{ color: '#818cf8' }}>FOR ALL</span><br />
                    &nbsp;&nbsp;<span style={{ color: '#818cf8' }}>USING</span> (agency_id = current_setting(<span style={{ color: '#a7f3d0' }}>'app.current_agency_id'</span>, <span style={{ color: '#f59e0b' }}>true</span>));
                  </div>
                  <p className="docs-paragraph">
                    If a database connection fails to set the agency context, queries automatically return 0 records,
                    ensuring fail-closed security guarantees.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
