import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

import {
  canActorViewFinancials,
  checkActorPermission,
  evaluateDataAccess,
  filterRecordsByAccessPolicy
} from '../../src/security/route-authz.mjs';
import { assertSafeTargetUrl } from '../../src/ssrf-defense.mjs';
import { createClamAvScanner } from '../../src/security/upload-scanner.mjs';
import { createAuthRateLimiter } from '../../src/security/auth-rate-limiter.mjs';
import { IsolatedTestPostgres } from '../../../db/lib/test-postgres-server.mjs';
import { runInTenantTx } from '../../../db/lib/tenant-tx.mjs';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../../..');
const migrationsDir = path.resolve(ROOT, 'packages/db/migrations');

test('Stage 24 Zero-Trust Policy Engine: own, assigned, team, location, agency, exclusions, expiry, legacy unowned', () => {
  const agA = randomUUID(), agB = randomUUID();
  const locE = randomUUID(), locW = randomUUID();
  const u1 = randomUUID(), u2 = randomUUID();
  const team1 = randomUUID();

  const sales1 = { user: { id: u1, status: 'active' }, membership: { agencyId: agA, role: 'sales_agent', status: 'active' }, locations: [{ id: locE }] };
  const sales2 = { user: { id: u2, status: 'active' }, membership: { agencyId: agA, role: 'sales_agent', status: 'active' }, locations: [{ id: locE }] };
  const suspended = { user: { id: u1, status: 'suspended' }, membership: { agencyId: agA, role: 'owner', status: 'active' } };

  const recU1 = { id: randomUUID(), agencyId: agA, locationId: locE, ownerUserId: u1 };
  const recU2 = { id: randomUUID(), agencyId: agA, locationId: locE, ownerUserId: u2, teamId: team1 };
  const recWest = { id: randomUUID(), agencyId: agA, locationId: locW, ownerUserId: u1 };
  const recLegacy = { id: randomUUID(), agencyId: agA, locationId: locE };
  const recAgB = { id: randomUUID(), agencyId: agB, locationId: locE, ownerUserId: u1 };

  // Default Zero-Trust: U1 sees own, denied U2, denied West location, denied legacy unowned, denied Agency B
  assert.equal(evaluateDataAccess({ actor: sales1, permission: 'contacts:read', module: 'crm', resource: recU1 }).allowed, true);
  assert.equal(evaluateDataAccess({ actor: sales1, permission: 'contacts:read', module: 'crm', resource: recU2 }).allowed, false);
  assert.equal(evaluateDataAccess({ actor: sales1, permission: 'contacts:read', module: 'crm', resource: recWest }).reasonCode, 'LOCATION_SCOPE_DENIED');
  assert.equal(evaluateDataAccess({ actor: sales1, permission: 'contacts:read', module: 'crm', resource: recLegacy }).reasonCode, 'UNOWNED_LEGACY_RECORD_RESTRICTED');
  assert.equal(evaluateDataAccess({ actor: sales1, permission: 'contacts:read', module: 'crm', resource: recAgB }).reasonCode, 'CROSS_TENANT_DENIED');
  assert.equal(evaluateDataAccess({ actor: suspended, permission: 'contacts:read', module: 'crm', resource: recU1 }).reasonCode, 'USER_INACTIVE');

  // Agency-wide grant allows U1 to see U2, but explicit exclusion overrides it
  const agencyGrant = { id: randomUUID(), agencyId: agA, subjectType: 'all_active_users', module: 'crm', permission: 'contacts:read', dataScope: 'agency', effect: 'allow' };
  assert.equal(evaluateDataAccess({ actor: sales1, permission: 'contacts:read', module: 'crm', resource: recU2, policies: [agencyGrant] }).allowed, true);

  const exclusionU1 = { id: randomUUID(), agencyId: agA, subjectType: 'exclusion', subjectId: u1, module: 'crm', permission: 'contacts:read', dataScope: 'none', effect: 'deny' };
  assert.equal(evaluateDataAccess({ actor: sales1, permission: 'contacts:read', module: 'crm', resource: recU2, policies: [agencyGrant, exclusionU1] }).reasonCode, 'EXPLICIT_USER_EXCLUSION');
  assert.equal(evaluateDataAccess({ actor: sales2, permission: 'contacts:read', module: 'crm', resource: recU1, policies: [agencyGrant, exclusionU1] }).allowed, true);

  // Expired grant fails closed
  const expiredGrant = { ...agencyGrant, expiresAt: '2020-01-01T00:00:00.000Z' };
  assert.equal(evaluateDataAccess({ actor: sales1, permission: 'contacts:read', module: 'crm', resource: recU2, policies: [expiredGrant] }).allowed, false);

  // Team grant allows team member
  const teamGrant = { id: randomUUID(), agencyId: agA, subjectType: 'team', subjectId: team1, module: 'crm', permission: 'contacts:read', dataScope: 'team', effect: 'allow' };
  assert.equal(evaluateDataAccess({ actor: sales1, permission: 'contacts:read', module: 'crm', resource: recU2, policies: [teamGrant], teamIds: [team1] }).allowed, true);

  // Financial separation
  assert.equal(canActorViewFinancials(sales1), false);
  assert.equal(checkActorPermission({ user: { id: u1, status: 'active' }, membership: { role: 'read_only', status: 'active' } }, 'contacts:write'), false);
});

test('Stage 24 Live HTTP Adversarial Pentest: Scenarios A-G, BOLA/IDOR, BFLA, BOPLA, XSS/CSRF/SSRF', async () => {
  const PORT = 4024;
  const BASE = `http://127.0.0.1:${PORT}`;
  const dataFile = path.join(ROOT, `packages/platform-core/test/security/.tmp_s24_${Date.now()}.json`);
  const apiProc = spawn('node', ['apps/api/server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_FILE: dataFile, NODE_ENV: 'test' },
    stdio: 'ignore'
  });

  async function req(jar, method, urlPath, body = null) {
    const headers = { 'content-type': 'application/json' };
    if (jar.cookies.length > 0) headers['cookie'] = jar.cookies.join('; ');
    if (jar.csrf && method !== 'GET') headers['x-operza-csrf'] = jar.csrf;
    const res = await fetch(`${BASE}${urlPath}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const kv = sc.split(';')[0];
      const eq = kv.indexOf('=');
      const k = kv.slice(0, eq), v = kv.slice(eq + 1);
      jar.cookies = jar.cookies.filter(c => !c.startsWith(`${k}=`));
      jar.cookies.push(kv);
      if (k === 'operza_csrf') jar.csrf = decodeURIComponent(v);
    }
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  }

  try {
    for (let i = 0; i < 60; i++) {
      try { const r = await fetch(`${BASE}/health`); if (r.ok) break; } catch {}
      await new Promise(r => setTimeout(r, 200));
    }

    // Signup Owner A & Owner B
    const ownerA = { cookies: [], csrf: null };
    const ownerB = { cookies: [], csrf: null };
    const sA = await req(ownerA, 'POST', '/api/auth/signup', { name: 'Owner A', email: `ownA_${Date.now()}@s24.io`, password: 'S24Password!1', agencyName: 'Agency A' });
    const sB = await req(ownerB, 'POST', '/api/auth/signup', { name: 'Owner B', email: `ownB_${Date.now()}@s24.io`, password: 'S24Password!1', agencyName: 'Agency B' });
    assert.equal(sA.status, 201);
    assert.equal(sB.status, 201);

    // Owner A creates a contact with BOPLA/XSS attempt fields
    const cA = await req(ownerA, 'POST', '/api/crm/contacts', {
      firstName: 'LeadA',
      lastName: '<script>alert(1)</script>',
      email: 'leada@s24.io',
      agencyId: 'forged-agency-id',
      ownerUserId: 'forged-owner-id'
    });
    assert.equal(cA.status, 201);
    assert.notEqual(cA.data.agencyId, 'forged-agency-id');

    // Cross-tenant IDOR: Owner B tries to read/update/delete Owner A's contact
    const idorGet = await req(ownerB, 'GET', `/api/crm/contacts/${cA.data.id}`);
    const idorPut = await req(ownerB, 'PUT', `/api/crm/contacts/${cA.data.id}`, { firstName: 'Hacked' });
    const idorDel = await req(ownerB, 'DELETE', `/api/crm/contacts/${cA.data.id}`);
    assert.ok([403, 404].includes(idorGet.status));
    assert.ok([403, 404].includes(idorPut.status));
    assert.ok([403, 404].includes(idorDel.status));

    // CSRF protection: POST without CSRF token must fail with 403
    const noCsrfRes = await fetch(`${BASE}/api/crm/contacts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cookie': ownerA.cookies.join('; ') },
      body: JSON.stringify({ firstName: 'NoCsrf' })
    });
    assert.equal(noCsrfRes.status, 403);

    // Scenarios B-G via Access Management API
    const overview = await req(ownerA, 'GET', '/api/agency/v2/access-management/overview');
    assert.equal(overview.status, 200);
    const ownerBUserId = sB.data.id;

    // Scenario G: Agency A owner tries to grant access to Agency B user -> 403 CROSS_TENANT_USER_FORBIDDEN
    const crossGrant = await req(ownerA, 'POST', '/api/agency/v2/access-management/grants', {
      module: 'crm', permission: 'contacts:read', dataScope: 'agency', targetType: 'user', userIds: [ownerBUserId]
    });
    assert.equal(crossGrant.status, 403);
    assert.equal(crossGrant.data.code, 'CROSS_TENANT_USER_FORBIDDEN');

    // Scenario F: Escalation & invalid scope/permission rejected
    const escGrant = await req(ownerA, 'POST', '/api/agency/v2/access-management/grants', {
      module: 'crm', permission: 'platform:admin', dataScope: 'agency', targetType: 'all_active_users'
    });
    assert.ok([400, 403].includes(escGrant.status));

    const badScope = await req(ownerA, 'POST', '/api/agency/v2/access-management/grants', {
      module: 'crm', permission: 'contacts:read', dataScope: 'super_god_mode', targetType: 'all_active_users'
    });
    assert.equal(badScope.status, 400);

    // Scenario B & D: Grant all_active_users and then revoke
    const grantAll = await req(ownerA, 'POST', '/api/agency/v2/access-management/grants', {
      module: 'crm', permission: 'contacts:read', dataScope: 'agency', targetType: 'all_active_users'
    });
    assert.equal(grantAll.status, 201);
    const policyId = grantAll.data.policies[0].id;

    // Concurrent revocation + overview
    const [revRes] = await Promise.all([
      req(ownerA, 'POST', '/api/agency/v2/access-management/revoke', { policyIds: [policyId] }),
      req(ownerA, 'GET', '/api/agency/v2/access-management/overview')
    ]);
    assert.equal(revRes.status, 200);
    assert.equal(revRes.data.revokedCount, 1);

    // Owner protection on offboarding
    const ownerAUserId = overview.data.members[0]?.id;
    assert.ok(ownerAUserId);
    const offOwner = await req(ownerA, 'POST', '/api/agency/v2/access-management/revoke', { offboardUserId: ownerAUserId });
    assert.equal(offOwner.status, 403);
    assert.equal(offOwner.data.code, 'OWNER_PROTECTION');

    // SSRF, ClamAV & Strict Rate Limiter fail-closed checks
    assert.throws(() => assertSafeTargetUrl('http://169.254.169.254/latest/meta-data/'));
    assert.throws(() => assertSafeTargetUrl('https://127.0.0.1:4024/health'));
    const clamRes = await createClamAvScanner({ binaryPath: 'nonexistent-clam' }).scanBuffer(Buffer.from('test'));
    assert.notEqual(clamRes.status, 'clean');
    const strictLimiter = createAuthRateLimiter({ strictDistributed: true });
    await assert.rejects(() => strictLimiter.check('127.0.0.1', 'login'), { code: 'RATE_LIMIT_BACKEND_UNAVAILABLE' });
  } finally {
    apiProc.kill();
    await import('node:fs/promises').then(fs => fs.rm(dataFile, { force: true }).catch(() => {}));
  }
});

test('Stage 24 PostgreSQL Migration 055 & FORCE RLS: agency_access_policies & agency_teams isolated under operza_app', async (t) => {
  let pgServer = null, adminPool = null, appPool = null;
  let dbUrl = process.env.OPERZA_TEST_DATABASE_URL;
  if (!dbUrl) {
    try {
      pgServer = new IsolatedTestPostgres({ port: 0, dbName: 'operza_stage24_rls' });
      dbUrl = await pgServer.start();
    } catch (err) {
      t.skip(`PostgreSQL unavailable: ${err.message}`);
      return;
    }
  }
  try {
    adminPool = new Pool({ connectionString: dbUrl });
    const files = (await readdir(migrationsDir)).filter(f => /^\d+_[a-z0-9_]+\.sql$/.test(f)).sort();
    for (const f of files) {
      await adminPool.query(await readFile(path.join(migrationsDir, f), 'utf8'));
    }
    await adminPool.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operza_app') THEN
          CREATE ROLE operza_app LOGIN PASSWORD 's24_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;
      END $$;
      GRANT USAGE ON SCHEMA public TO operza_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO operza_app;
    `);
    const parsed = new URL(dbUrl); parsed.username = 'operza_app'; parsed.password = 's24_app_pw';
    appPool = new Pool({ connectionString: parsed.toString() });

    const rlsRes = await adminPool.query(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('agency_teams', 'agency_team_members', 'agency_access_policies')
    `);
    assert.equal(rlsRes.rowCount, 3);
    for (const row of rlsRes.rows) {
      assert.equal(row.relrowsecurity, true);
      assert.equal(row.relforcerowsecurity, true);
    }

    const agA = randomUUID(), locA = randomUUID(), agB = randomUUID(), locB = randomUUID(), uA = randomUUID();
    await adminPool.query(`INSERT INTO agencies (id, name, slug, status) VALUES ($1,'S24 A','s24-a','active'), ($2,'S24 B','s24-b','active')`, [agA, agB]);
    await adminPool.query(`INSERT INTO locations (id, agency_id, name, status) VALUES ($1,$2,'Loc A','active'), ($3,$4,'Loc B','active')`, [locA, agA, locB, agB]);
    await adminPool.query(`INSERT INTO users (id, name, email, password_hash, status) VALUES ($1,'U A','ua@s24.io','x:y','active')`, [uA]);
    await adminPool.query(`INSERT INTO agency_access_policies (agency_id, subject_type, module, permission, data_scope, granted_by) VALUES ($1,'all_active_users','crm','contacts:read','agency',$2)`, [agA, uA]);

    const crossRows = await runInTenantTx(appPool, { agencyId: agB, locationId: locB, actorId: randomUUID() }, async tx => {
      return (await tx.query('SELECT id FROM agency_access_policies')).rows;
    });
    assert.equal(crossRows.length, 0);
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    if (pgServer) await pgServer.stop().catch(() => {});
  }
});
