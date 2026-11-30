import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../../..');

test('Stage 25 Zero-Trust Enforcement: Opportunities, Tasks, Legacy v1 RBAC, Ownership & Immediate Revocation', async () => {
  const PORT = 4025;
  const BASE = `http://127.0.0.1:${PORT}`;
  const dataFile = path.join(ROOT, `packages/platform-core/test/security/.tmp_s25_${Date.now()}.json`);

  let apiProc = spawn('node', ['apps/api/server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_FILE: dataFile, NODE_ENV: 'test' },
    stdio: 'ignore'
  });

  async function waitReady() {
    for (let i = 0; i < 60; i++) {
      try { const r = await fetch(`${BASE}/health`); if (r.ok) return; } catch {}
      await new Promise(r => setTimeout(r, 200));
    }
  }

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
    await waitReady();

    // 1. Signup Owner A
    const ownerA = { cookies: [], csrf: null };
    const sA = await req(ownerA, 'POST', '/api/auth/signup', {
      name: 'Owner A', email: `ownA_${Date.now()}@s25.io`, password: 'S25Password!1', agencyName: 'Agency Alpha'
    });
    assert.equal(sA.status, 201);

    // Owner A creates Contact, Opportunity, and Task
    const cOwner = await req(ownerA, 'POST', '/api/crm/contacts', { firstName: 'OwnerLead', email: 'ol@s25.io' });
    assert.equal(cOwner.status, 201);
    const oOwner = await req(ownerA, 'POST', '/api/crm/opportunities', {
      name: 'Owner Enterprise Deal', value: 12000, contactId: cOwner.data.id, pipelineId: 'default', stageId: 'qualified'
    });
    assert.equal(oOwner.status, 201);
    const tOwner = await req(ownerA, 'POST', '/api/crm/tasks', {
      title: 'Owner Follow-up Task', contactId: cOwner.data.id, opportunityId: oOwner.data.id
    });
    assert.equal(tOwner.status, 201);

    // 2. Invite & signup Sales User 1 and Read-Only User in Agency Alpha via store fixture or signup+role
    // Create Sales User 1 and Read-Only User directly in Agency Alpha via invitation acceptance
    const invSales = await req(ownerA, 'POST', '/api/agency/v2/invitations', { email: `sales1_${Date.now()}@s25.io`, role: 'sales_agent' });
    assert.equal(invSales.status, 201);
    const invRo = await req(ownerA, 'POST', '/api/agency/v2/invitations', { email: `ro_${Date.now()}@s25.io`, role: 'read_only' });
    assert.equal(invRo.status, 201);

    // Signup Sales1 & RO as new users and link them to Agency Alpha in store, OR accept invitation if supported:
    const roJar = { cookies: [], csrf: null };
    const roEmail = `ro_${Date.now()}@s25.io`;
    await req(roJar, 'POST', '/api/auth/signup', { name: 'RO User', email: roEmail, password: 'S25Password!1', agencyName: 'TempRO' });

    const salesJar = { cookies: [], csrf: null };
    const salesEmail = `sales1_${Date.now()}@s25.io`;
    await req(salesJar, 'POST', '/api/auth/signup', { name: 'Sales 1', email: salesEmail, password: 'S25Password!1', agencyName: 'TempSales' });

    // Re-point RO and Sales1 memberships in JSON store to Agency Alpha with read_only and sales_agent roles
    const ov = await req(ownerA, 'GET', '/api/agency/v2/access-management/overview');
    const ownerAgencyId = ov.data.policies?.[0]?.agencyId || (JSON.parse(await readFile(dataFile, 'utf8')).agencies.find(a => a.name === 'Agency Alpha')).id;
    const rawStore = JSON.parse(await readFile(dataFile, 'utf8'));
    const roUser = rawStore.users.find(u => u.email === roEmail);
    const salesUser = rawStore.users.find(u => u.email === salesEmail);
    rawStore.memberships = rawStore.memberships.map(m => {
      if (m.userId === roUser.id) return { ...m, agencyId: ownerAgencyId, role: 'read_only', status: 'active' };
      if (m.userId === salesUser.id) return { ...m, agencyId: ownerAgencyId, role: 'sales_agent', status: 'active' };
      return m;
    });
    await writeFile(dataFile, JSON.stringify(rawStore, null, 2));

    // Restart server so updated memberships are loaded from store
    apiProc.kill();
    await new Promise(r => setTimeout(r, 300));
    apiProc = spawn('node', ['apps/api/server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT), DATA_FILE: dataFile, NODE_ENV: 'test' },
      stdio: 'ignore'
    });
    await waitReady();

    // Re-login so session agencyId points to Agency Alpha
    const ownerEmail = rawStore.users.find(u => u.id === sA.data.id)?.email;
    await req(ownerA, 'POST', '/api/auth/login', { email: ownerEmail, password: 'S25Password!1' });
    await req(roJar, 'POST', '/api/auth/login', { email: roEmail, password: 'S25Password!1' });
    await req(salesJar, 'POST', '/api/auth/login', { email: salesEmail, password: 'S25Password!1' });

    // 3. Read-Only User: denied ALL legacy v1 write endpoints (403)
    const roChecks = await Promise.all([
      req(roJar, 'POST', '/api/crm/opportunities', { name: 'Hacked Opp' }),
      req(roJar, 'PUT', `/api/crm/opportunities/${oOwner.data.id}`, { name: 'Hacked' }),
      req(roJar, 'DELETE', `/api/crm/opportunities/${oOwner.data.id}`),
      req(roJar, 'POST', '/api/crm/tasks', { title: 'Hacked Task' }),
      req(roJar, 'PUT', `/api/crm/tasks/${tOwner.data.id}`, { title: 'Hacked' }),
      req(roJar, 'DELETE', `/api/crm/tasks/${tOwner.data.id}`),
      req(roJar, 'POST', '/api/crm/pipelines', { name: 'Hacked Pipe' }),
      req(roJar, 'POST', '/api/crm/workflows', { name: 'Hacked WF' })
    ]);
    for (const r of roChecks) {
      assert.equal(r.status, 403, `Expected 403 for read_only write, got ${r.status}`);
    }

    // 4. Sales User 1 (own scope by default): CANNOT see or mutate Owner A's Opportunity or Task!
    const salesOppList1 = await req(salesJar, 'GET', '/api/crm/opportunities');
    assert.equal(salesOppList1.status, 200);
    assert.equal(salesOppList1.data.data.some(o => o.id === oOwner.data.id), false, 'Sales1 must not see Owner A opportunity under own scope');

    const salesOppSummary1 = await req(salesJar, 'GET', '/api/crm/opportunities/pipeline-summary');
    assert.equal(salesOppSummary1.status, 200);
    assert.equal(salesOppSummary1.data.summary.length, 0, 'Pipeline summary must not leak Owner A opportunity counts');

    const salesOppDetail = await req(salesJar, 'GET', `/api/crm/opportunities/${oOwner.data.id}`);
    assert.equal(salesOppDetail.status, 403);

    const salesOppPut = await req(salesJar, 'PUT', `/api/crm/opportunities/${oOwner.data.id}`, { stageId: 'won' });
    assert.equal(salesOppPut.status, 403);

    const salesTaskList1 = await req(salesJar, 'GET', '/api/crm/tasks');
    assert.equal(salesTaskList1.status, 200);
    assert.equal(salesTaskList1.data.data.some(t => t.id === tOwner.data.id), false, 'Sales1 must not see Owner A task under own scope');

    const salesTaskDetail = await req(salesJar, 'GET', `/api/crm/tasks/${tOwner.data.id}`);
    assert.equal(salesTaskDetail.status, 403);

    // Sales1 creates their own opportunity & task -> visible to Sales1
    const s1Opp = await req(salesJar, 'POST', '/api/crm/opportunities', { name: 'Sales1 Own Deal', value: 3000, ownerUserId: 'forged-id' });
    assert.equal(s1Opp.status, 201);
    assert.equal(s1Opp.data.ownerUserId, salesUser.id);

    // 5. Owner grants agency-wide CRM '*' -> Sales1 immediately sees Owner A's opportunity without re-login!
    const grantOpp = await req(ownerA, 'POST', '/api/agency/v2/access-management/grants', {
      module: 'crm', permission: '*', dataScope: 'agency', targetType: 'all_active_users'
    });
    assert.equal(grantOpp.status, 201);

    const salesOppList2 = await req(salesJar, 'GET', '/api/crm/opportunities');
    assert.equal(salesOppList2.data.data.some(o => o.id === oOwner.data.id), true, 'Sales1 should see shared opportunity after agency grant');

    // 6. Owner excludes Sales1 -> Sales1 loses access immediately on next request!
    const excl = await req(ownerA, 'POST', '/api/agency/v2/access-management/exclusions', {
      userIds: [salesUser.id], module: 'crm', permission: '*'
    });
    assert.equal(excl.status, 201);

    const salesOppList3 = await req(salesJar, 'GET', '/api/crm/opportunities');
    assert.equal(salesOppList3.data.data.some(o => o.id === oOwner.data.id), false, 'Excluded Sales1 must immediately lose access');
  } finally {
    apiProc.kill();
    await rm(dataFile, { force: true }).catch(() => {});
  }
});
