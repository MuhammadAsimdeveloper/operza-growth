import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

import {
  canRoleGrantPolicy,
  evaluateDataAccess
} from '../../src/security/route-authz.mjs';
import { IsolatedTestPostgres } from '../../../db/lib/test-postgres-server.mjs';
import { runInTenantTx } from '../../../db/lib/tenant-tx.mjs';
import { createAgencyAccessPoliciesRepository } from '../../../db/lib/agency-access-policies-repository.mjs';
import { handleAgency2Routes } from '../../../../apps/api/routes/agency2.mjs';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../../..');
const migrationsDir = path.resolve(ROOT, 'packages/db/migrations');

function makeJar() {
  return { cookies: [], csrf: '' };
}

async function httpReq(base, jar, method, urlPath, body = null, extraHeaders = {}) {
  const headers = { 'content-type': 'application/json', ...extraHeaders };
  if (jar?.cookies?.length > 0) headers['cookie'] = jar.cookies.join('; ');
  if (jar?.csrf && method !== 'GET') headers['x-operza-csrf'] = jar.csrf;
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  if (jar) {
    for (const sc of setCookies) {
      const kv = sc.split(';')[0];
      const eq = kv.indexOf('=');
      const k = kv.slice(0, eq);
      const v = kv.slice(eq + 1);
      jar.cookies = jar.cookies.filter(c => !c.startsWith(`${k}=`));
      jar.cookies.push(kv);
      if (k === 'operza_csrf') jar.csrf = decodeURIComponent(v);
    }
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function waitHealthy(base) {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`${base}/health`);
      if (r.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`API server at ${base} failed to become healthy`);
}

test('Stage 25.1 Policy Engine Repairs: missing agency, location enforcement, admin data separation, invalid expiry, grant matrix', () => {
  const agA = randomUUID();
  const locE = randomUUID();
  const u1 = randomUUID();
  const u2 = randomUUID();

  // 1. Missing agency context fails closed
  const noAgencyActor = { user: { id: u1, status: 'active' }, membership: { role: 'owner', status: 'active' } };
  assert.equal(
    evaluateDataAccess({ actor: noAgencyActor, permission: 'contacts:read', module: 'crm', resource: { id: randomUUID(), agencyId: agA, ownerUserId: u1 } }).reasonCode,
    'MISSING_AGENCY_CONTEXT'
  );

  // 2. Owner/Admin defaults to 'own' scope — does NOT automatically read another user's private record
  const ownerActor = { user: { id: u1, status: 'active' }, membership: { agencyId: agA, role: 'owner', status: 'active' }, locations: [locE] };
  const adminActor = { user: { id: u1, status: 'active' }, membership: { agencyId: agA, role: 'admin', status: 'active' }, locations: [locE] };
  const privateRecU2 = { id: randomUUID(), agencyId: agA, locationId: locE, ownerUserId: u2 };

  assert.equal(evaluateDataAccess({ actor: ownerActor, permission: 'contacts:read', module: 'crm', resource: privateRecU2 }).allowed, false);
  assert.equal(evaluateDataAccess({ actor: adminActor, permission: 'contacts:read', module: 'crm', resource: privateRecU2 }).allowed, false);
  assert.equal(evaluateDataAccess({ actor: ownerActor, permission: 'opportunities:read', module: 'crm', resource: { id: randomUUID(), agencyId: agA, locationId: locE, ownerId: u1 } }).allowed, true);
  assert.equal(evaluateDataAccess({ actor: ownerActor, permission: 'opportunities:read', module: 'crm', resource: { id: randomUUID(), agencyId: agA, locationId: locE, ownerId: u2 } }).allowed, false);

  // Explicit agency grant enables access
  const agencyGrant = { id: randomUUID(), agencyId: agA, subjectType: 'all_active_users', module: 'crm', permission: 'contacts:read', dataScope: 'agency', effect: 'allow' };
  assert.equal(evaluateDataAccess({ actor: adminActor, permission: 'contacts:read', module: 'crm', resource: privateRecU2, policies: [agencyGrant] }).allowed, true);

  // 3. Location-scoped grant fails closed when actor locations are empty or resource location is missing
  const locMgrNoLocs = { user: { id: u1, status: 'active' }, membership: { agencyId: agA, role: 'location_manager', status: 'active' }, locations: [] };
  assert.equal(
    evaluateDataAccess({ actor: locMgrNoLocs, permission: 'contacts:read', module: 'crm', resource: privateRecU2 }).reasonCode,
    'LOCATION_SCOPE_DENIED'
  );
  const locGrant = { id: randomUUID(), agencyId: agA, subjectType: 'user', subjectId: u1, module: 'crm', permission: 'contacts:read', dataScope: 'location', effect: 'allow' };
  assert.equal(
    evaluateDataAccess({ actor: locMgrNoLocs, permission: 'contacts:read', module: 'crm', resource: { id: randomUUID(), agencyId: agA, ownerUserId: u2 }, policies: [locGrant] }).reasonCode,
    'LOCATION_SCOPE_DENIED'
  );

  // 4. Malformed expiry fails closed
  const malformedExpiryGrant = { ...agencyGrant, expiresAt: 'not-a-valid-date' };
  assert.equal(
    evaluateDataAccess({ actor: adminActor, permission: 'contacts:read', module: 'crm', resource: privateRecU2, policies: [malformedExpiryGrant] }).allowed,
    false
  );

  // 5. Grantable-permission matrix
  assert.equal(canRoleGrantPolicy({ callerRole: 'admin', module: '*', permission: '*', dataScope: 'agency' }).allowed, false);
  assert.equal(canRoleGrantPolicy({ callerRole: 'admin', module: 'agency', permission: 'agency:billing:manage', dataScope: 'agency' }).allowed, false);
  assert.equal(canRoleGrantPolicy({ callerRole: 'owner', module: 'agency', permission: 'platform:admin', dataScope: 'agency' }).allowed, false);
  assert.equal(canRoleGrantPolicy({ callerRole: 'admin', module: 'crm', permission: 'contacts:read', dataScope: 'agency' }).allowed, true);
  assert.equal(canRoleGrantPolicy({ callerRole: 'sales_agent', module: 'crm', permission: 'contacts:read', dataScope: 'agency' }).allowed, false);
});

test('Stage 25.1 Staging/Production Fail-Closed without pgPool in agency2 access-management', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    let status = 200;
    let payload = null;
    const res = { writeHead() {}, end() {} };
    const handled = await handleAgency2Routes(
      { method: 'GET', url: '/api/agency/v2/access-management/overview', headers: { host: 'localhost' } },
      res,
      {
        method: 'GET',
        pathname: '/api/agency/v2/access-management/overview',
        url: new URL('http://localhost/api/agency/v2/access-management/overview'),
        readBody: async () => ({}),
        sendJson: (_r, s, d) => { status = s; payload = d; },
        state: {},
        actor: { user: { id: 'u1', role: 'owner' }, membership: { agencyId: 'ag1', role: 'owner', status: 'active' } },
        agency: { id: 'ag1' },
        activeLocation: { id: 'loc1' },
        pgPool: null
      }
    );
    assert.equal(handled, true);
    assert.equal(status, 503);
    assert.equal(payload.code, 'POLICY_PERSISTENCE_REQUIRED');
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('Stage 25.1 Real PostgreSQL Multi-Instance Persistent Access Control, Adversarial Matrix A-L & RLS', async () => {
  const pgServer = new IsolatedTestPostgres({ port: 54399 });
  const adminUrl = await pgServer.start();
  const adminPool = new Pool({ connectionString: adminUrl });
  const appUrl = adminUrl.replace(/\/\/[^@]+@/, '//operza_app:operza_app_secret@');
  const workerUrl = adminUrl.replace(/\/\/[^@]+@/, '//operza_worker:operza_worker_secret@');
  const appPool = new Pool({ connectionString: appUrl });
  const workerPool = new Pool({ connectionString: workerUrl });

  const PORT_1 = 4031;
  const PORT_2 = 4032;
  const BASE_1 = `http://127.0.0.1:${PORT_1}`;
  const BASE_2 = `http://127.0.0.1:${PORT_2}`;
  let proc1 = null;
  let proc2 = null;

  try {
    const files = (await readdir(migrationsDir)).filter(f => f.endsWith('.sql')).sort();
    for (const file of files) {
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      await adminPool.query(sql);
    }

    // Grant permissions on newly added/altered tables just in case
    await adminPool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE agency_teams, agency_team_members, agency_access_policies, tasks, agencies, locations, agency_memberships, users, auth_sessions, agency_audit_events TO operza_app, operza_worker`);

    const envCommon = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: appUrl,
      PGPOOL_URL: appUrl,
      SESSION_SECRET: 'stage25_persistent_access_control_test_secret_min_32'
    };

    proc1 = spawn('node', ['apps/api/server.mjs'], { cwd: ROOT, env: { ...envCommon, PORT: String(PORT_1) }, stdio: 'ignore' });
    proc2 = spawn('node', ['apps/api/server.mjs'], { cwd: ROOT, env: { ...envCommon, PORT: String(PORT_2) }, stdio: 'ignore' });
    await Promise.all([waitHealthy(BASE_1), waitHealthy(BASE_2)]);

    // Signup Agency Alpha (Owner Alpha) & Agency Beta (Owner Beta) on Instance 1
    const ownerA = makeJar();
    const signupA = await httpReq(BASE_1, ownerA, 'POST', '/api/auth/signup', {
      name: 'Owner Alpha', email: `owner_a_${Date.now()}@operza.io`, password: 'Password123!', agencyName: 'Alpha Agency'
    });
    assert.equal(signupA.status, 201);
    const sessA = await httpReq(BASE_1, ownerA, 'GET', '/api/auth/session');
    assert.equal(sessA.status, 200);
    const agAId = sessA.data.agency?.id || sessA.data.id;
    const locAId = sessA.data.activeLocation?.id || sessA.data.locations?.[0]?.id;

    const ownerB = makeJar();
    const signupB = await httpReq(BASE_1, ownerB, 'POST', '/api/auth/signup', {
      name: 'Owner Beta', email: `owner_b_${Date.now()}@operza.io`, password: 'Password123!', agencyName: 'Beta Agency'
    });
    assert.equal(signupB.status, 201);
    const sessB = await httpReq(BASE_1, ownerB, 'GET', '/api/auth/session');
    assert.equal(sessB.status, 200);
    const agBId = sessB.data.agency?.id || sessB.data.id;
    const locBId = sessB.data.activeLocation?.id || sessB.data.locations?.[0]?.id;

    // Create Admin Alpha, Sales 1, Sales 2 in Agency Alpha backed by PostgreSQL
    async function createMember(role, label) {
      const email = `${label.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@operza.io`;
      const jar = makeJar();
      const s = await httpReq(BASE_1, jar, 'POST', '/api/auth/signup', {
        name: label, email, password: 'Password123!', agencyName: `Temp_${label}`
      });
      assert.equal(s.status, 201);
      const uRes = await adminPool.query('SELECT id, name, email FROM users WHERE email = $1', [email]);
      const user = uRes.rows[0];
      assert.ok(user?.id);
      await adminPool.query(
        `UPDATE agency_memberships SET agency_id = $1, role = $2, status = 'active' WHERE user_id = $3`,
        [agAId, role, user.id]
      );
      await adminPool.query(
        `INSERT INTO user_location_memberships (agency_id, user_id, location_id, status)
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT DO NOTHING`,
        [agAId, user.id, locAId]
      );
      // Re-login cleanly so session resolves against Agency Alpha
      const freshJar = makeJar();
      const login = await httpReq(BASE_1, freshJar, 'POST', '/api/auth/login', { email, password: 'Password123!' });
      assert.equal(login.status, 200);
      return { jar: freshJar, user };
    }

    const adminA = await createMember('admin', 'AdminAlpha');
    const sales1 = await createMember('member', 'Sales1');
    const sales2 = await createMember('member', 'Sales2');

    // Scenario A: Default Privacy + Admin Separation
    const c1 = await httpReq(BASE_1, sales1.jar, 'POST', '/api/crm/contacts', { firstName: 'S1', lastName: 'Lead', email: 's1@example.com' });
    const c2 = await httpReq(BASE_1, sales2.jar, 'POST', '/api/crm/contacts', { firstName: 'S2', lastName: 'Lead', email: 's2@example.com' });
    assert.equal(c1.status, 201);
    assert.equal(c2.status, 201);

    const o2 = await httpReq(BASE_1, sales2.jar, 'POST', '/api/crm/opportunities', { name: 'S2 Secret Opp', value: 12000, pipelineId: randomUUID(), stageId: randomUUID() });
    const t2 = await httpReq(BASE_1, sales2.jar, 'POST', '/api/crm/tasks', { title: 'S2 Secret Task' });
    assert.equal(o2.status, 201);
    assert.equal(t2.status, 201);

    // Sales 1 denied Sales 2's contact, opp, task
    assert.equal((await httpReq(BASE_1, sales1.jar, 'GET', `/api/crm/contacts/${c2.data.id}`)).status, 403);
    assert.equal((await httpReq(BASE_1, sales1.jar, 'PUT', `/api/crm/contacts/${c2.data.id}`, { company: 'Hacked' })).status, 403);
    assert.equal((await httpReq(BASE_1, sales1.jar, 'DELETE', `/api/crm/contacts/${c2.data.id}`)).status, 403);
    assert.equal((await httpReq(BASE_1, sales1.jar, 'GET', `/api/crm/opportunities/${o2.data.id}`)).status, 403);
    assert.equal((await httpReq(BASE_1, sales1.jar, 'GET', `/api/crm/tasks/${t2.data.id}`)).status, 403);

    // Admin Alpha ALSO denied Sales 2's private contact without an explicit grant!
    assert.equal((await httpReq(BASE_1, adminA.jar, 'GET', `/api/crm/contacts/${c2.data.id}`)).status, 403);

    // Scenario F: Bulk Tag & Merge rejected on unauthorized contact, pagination total excludes Sales 2's contact
    const bulkTry = await httpReq(BASE_1, sales1.jar, 'POST', '/api/crm/contacts/bulk-tag', { contactIds: [c1.data.id, c2.data.id], tag: 'hijacked' });
    assert.equal(bulkTry.status, 403);
    const mergeTry = await httpReq(BASE_1, sales1.jar, 'POST', '/api/crm/contacts/merge', { primaryId: c1.data.id, mergeIds: [c2.data.id] });
    assert.equal(mergeTry.status, 403);
    const s1List = await httpReq(BASE_1, sales1.jar, 'GET', '/api/crm/contacts');
    assert.equal(s1List.data.pagination.total, 1);

    // Admin Grant Authority: Admin cannot grant global */* or agency:billing:manage
    assert.equal(
      (await httpReq(BASE_1, adminA.jar, 'POST', '/api/agency/v2/access-management/grants', {
        module: '*', permission: '*', dataScope: 'agency', targetType: 'all_active_users'
      })).status,
      403
    );

    // Scenario B & J: Admin Alpha grants CRM '*' agency scope on Instance 1 -> persisted in PG -> Instance 2 immediately honors it!
    const grantRes = await httpReq(BASE_1, adminA.jar, 'POST', '/api/agency/v2/access-management/grants', {
      module: 'crm', permission: '*', dataScope: 'agency', targetType: 'all_active_users', reason: 'Team collaboration'
    });
    assert.equal(grantRes.status, 201);
    const policyId = grantRes.data.policies[0].id;

    const dbPolEarly = await adminPool.query('SELECT id, agency_id FROM agency_access_policies');
    // Verify Instance 2 sees policy and allows Sales 1 to read Sales 2's records
    const ov2 = await httpReq(BASE_2, adminA.jar, 'GET', '/api/agency/v2/access-management/overview');
    assert.equal(ov2.status, 200);
    assert.equal(ov2.data.policies.some(p => p.id === policyId), true, `Expected ${policyId} (agAId=${agAId}, dbRows=${JSON.stringify(dbPolEarly.rows)}) in ${JSON.stringify(ov2.data)}`);
    assert.equal((await httpReq(BASE_2, sales1.jar, 'GET', `/api/crm/contacts/${c2.data.id}`)).status, 200);
    assert.equal((await httpReq(BASE_2, sales1.jar, 'GET', `/api/crm/opportunities/${o2.data.id}`)).status, 200);
    assert.equal((await httpReq(BASE_2, sales1.jar, 'GET', `/api/crm/tasks/${t2.data.id}`)).status, 200);

    // Cross-agency remains strictly blocked
    assert.equal((await httpReq(BASE_2, ownerB, 'GET', `/api/crm/contacts/${c2.data.id}`)).status, 404);

    // Verify durable PostgreSQL row & audit event
    const dbPol = await adminPool.query('SELECT * FROM agency_access_policies WHERE id = $1', [policyId]);
    assert.equal(dbPol.rows.length, 1);
    assert.equal(dbPol.rows[0].agency_id, agAId);
    const dbAudit = await adminPool.query(`SELECT * FROM agency_audit_events WHERE agency_id = $1 AND action = 'agency.access_policy.granted'`, [agAId]);
    assert.equal(dbAudit.rows.length >= 1, true);

    // Scenario C: Individual Exclusion on Instance 1 -> Instance 2 immediately denies Sales 2
    const exclRes = await httpReq(BASE_1, adminA.jar, 'POST', '/api/agency/v2/access-management/exclusions', {
      userIds: [sales2.user.id], module: 'crm', permission: '*'
    });
    assert.equal(exclRes.status, 201);
    assert.equal((await httpReq(BASE_2, sales2.jar, 'GET', `/api/crm/contacts/${c1.data.id}`)).status, 403);
    assert.equal((await httpReq(BASE_2, sales1.jar, 'GET', `/api/crm/contacts/${c2.data.id}`)).status, 200);

    // Scenario G: Revoke policy on Instance 1 -> Instance 2 immediately denies Sales 1, and survives Instance 1 restart
    const revRes = await httpReq(BASE_1, adminA.jar, 'POST', '/api/agency/v2/access-management/revoke', {
      policyIds: [policyId]
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.data.revokedCount, 1);
    assert.equal((await httpReq(BASE_2, sales1.jar, 'GET', `/api/crm/contacts/${c2.data.id}`)).status, 403);

    // Restart Instance 1 and verify revoked state persists
    proc1.kill();
    await new Promise(r => setTimeout(r, 400));
    proc1 = spawn('node', ['apps/api/server.mjs'], { cwd: ROOT, env: { ...envCommon, PORT: String(PORT_1) }, stdio: 'ignore' });
    await waitHealthy(BASE_1);
    assert.equal((await httpReq(BASE_1, sales1.jar, 'GET', `/api/crm/contacts/${c2.data.id}`)).status, 403);

    // Offboard Sales 2 -> membership & session revoked in PostgreSQL
    const offRes = await httpReq(BASE_1, adminA.jar, 'POST', '/api/agency/v2/access-management/revoke', {
      offboardUserId: sales2.user.id
    });
    assert.equal(offRes.status, 200);
    assert.equal((await httpReq(BASE_2, sales2.jar, 'GET', '/api/crm/contacts')).status, 401, 'revoked sessions are unauthenticated after offboarding');

    // Scenario E & H: Composite FK prevents cross-agency team membership; concurrent grants deduplicate; RLS enforced on operza_app/worker
    const teamAId = randomUUID();
    await adminPool.query(`INSERT INTO agency_teams (id, agency_id, location_id, name, created_by) VALUES ($1, $2, $3, 'Team East', $4)`, [teamAId, agAId, locAId, sales1.user.id]);
    await assert.rejects(
      adminPool.query(`INSERT INTO agency_team_members (agency_id, team_id, user_id) VALUES ($1, $2, $3)`, [agBId, teamAId, sales1.user.id]),
      /fk_agency_team_members_agency_team/
    );

    const policiesRepo = createAgencyAccessPoliciesRepository();
    await Promise.all([
      runInTenantTx(appPool, { agencyId: agAId, locationId: locAId, actorId: adminA.user.id }, tx =>
        policiesRepo.createGrantsTransactional(tx, {
          actorId: adminA.user.id,
          grants: [{ subjectType: 'user', subjectId: sales1.user.id, module: 'crm', permission: 'contacts:read', dataScope: 'agency' }]
        })
      ),
      runInTenantTx(appPool, { agencyId: agAId, locationId: locAId, actorId: adminA.user.id }, tx =>
        policiesRepo.createGrantsTransactional(tx, {
          actorId: adminA.user.id,
          grants: [{ subjectType: 'user', subjectId: sales1.user.id, module: 'crm', permission: 'contacts:read', dataScope: 'agency' }]
        })
      )
    ]);
    const dupCheck = await adminPool.query(
      `SELECT COUNT(*)::int AS cnt FROM agency_access_policies WHERE agency_id = $1 AND subject_type = 'user' AND subject_id = $2 AND module = 'crm' AND permission = 'contacts:read' AND revoked_at IS NULL`,
      [agAId, sales1.user.id]
    );
    assert.equal(dupCheck.rows[0].cnt, 1);

    // RLS check under operza_app & operza_worker for Agency Beta sees 0 Alpha policies
    const betaPoliciesUnderApp = await runInTenantTx(appPool, { agencyId: agBId, locationId: locBId, actorId: 'system' }, tx =>
      tx.query('SELECT * FROM agency_access_policies')
    );
    assert.equal(betaPoliciesUnderApp.rows.length, 0);
    const betaPoliciesUnderWorker = await runInTenantTx(workerPool, { agencyId: agBId, locationId: locBId, actorId: 'worker' }, tx =>
      tx.query('SELECT * FROM agency_access_policies')
    );
    assert.equal(betaPoliciesUnderWorker.rows.length, 0);
  } finally {
    if (proc1) proc1.kill();
    if (proc2) proc2.kill();
    await appPool.end();
    await workerPool.end();
    await adminPool.end();
    await pgServer.stop();
  }
});
