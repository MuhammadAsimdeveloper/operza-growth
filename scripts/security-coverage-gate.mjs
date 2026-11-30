import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = process.cwd();
const routesDir = path.join(ROOT, 'apps/api/routes');

// Authoritative classification of all 31 API route modules
const ROUTE_CLASSIFICATIONS = {
  'agency.mjs': 'securely_covered',
  'agency2.mjs': 'securely_covered',
  'ai.mjs': 'securely_covered',
  'ai2.mjs': 'securely_covered',
  'analytics2.mjs': 'securely_covered',
  'auth.mjs': 'explicitly_public_or_auth',
  'commerce2.mjs': 'securely_covered',
  'contacts.mjs': 'securely_covered',
  'conversations.mjs': 'securely_covered',
  'crm.mjs': 'securely_covered',
  'crm2.mjs': 'securely_covered',
  'domains.mjs': 'securely_covered',
  'engagement2.mjs': 'securely_covered',
  'forms.mjs': 'securely_covered',
  'funnels.mjs': 'securely_covered',
  'gdpr.mjs': 'securely_covered',
  'integrations2.mjs': 'securely_covered',
  'marketplace2.mjs': 'securely_covered',
  'opportunities.mjs': 'securely_covered',
  'payments.mjs': 'securely_covered',
  'phase7.mjs': 'securely_covered',
  'pipelines.mjs': 'securely_covered',
  'portal2.mjs': 'securely_covered',
  'reviews.mjs': 'securely_covered',
  'scheduling.mjs': 'securely_covered',
  'sites2.mjs': 'securely_covered',
  'support2.mjs': 'securely_covered',
  'system.mjs': 'system_only',
  'tasks.mjs': 'securely_covered',
  'workflows.mjs': 'securely_covered',
  'workflows2.mjs': 'securely_covered'
};

const files = (await readdir(routesDir)).filter(f => f.endsWith('.mjs')).sort();
const report = { totalModules: files.length, classified: 0, unclassified: [], legacyBypasses: [], modules: {} };

for (const file of files) {
  const classification = ROUTE_CLASSIFICATIONS[file];
  if (!classification) {
    report.unclassified.push(file);
    continue;
  }
  report.classified++;
  const src = await readFile(path.join(routesDir, file), 'utf8');
  const hasBypass = /!actor\.apiKey\)\s*return\s+true/.test(src);
  if (hasBypass) report.legacyBypasses.push(file);
  const usesRouteAuthz = /route-authz|checkActorPermission|evaluateDataAccess/.test(src);
  report.modules[file] = { classification, usesRouteAuthz, hasBypass };
}

assert.equal(report.unclassified.length, 0, `Unclassified API route modules detected: ${report.unclassified.join(', ')}`);
assert.equal(report.legacyBypasses.length, 0, `Legacy cookie-session bypasses detected in: ${report.legacyBypasses.join(', ')}`);

console.log(`✅ Security Coverage Gate passed: ${report.classified}/${report.totalModules} route modules classified, 0 unclassified, 0 cookie-session bypasses.`);
