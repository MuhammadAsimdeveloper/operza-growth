import test from 'node:test';
import assert from 'node:assert/strict';
import { createAi2Repository } from '../lib/ai-2-repository.mjs';

function fakeTx(handler) {
  const calls = [];
  return {
    agencyId: 'agency-1',
    locationId: 'location-1',
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      return handler(sql, params, calls);
    }
  };
}

test('AI usage event writes a durable agency-wide monthly rollup across locations', async () => {
  const tx = fakeTx(async (sql, params) => {
    if (sql.includes('INSERT INTO ai_usage_events')) {
      return { rows: [{ id: 'usage-1', request_type: 'chat', input_tokens: 12, output_tokens: 6 }] };
    }
    if (sql.includes('INSERT INTO ai_agency_usage_monthly')) {
      return { rows: [], rowCount: 1 };
    }
    throw new Error('Unexpected SQL: ' + sql);
  });
  const repo = createAi2Repository();

  const usage = await repo.recordUsageEvent(tx, {
    userId: 'user-1',
    agentId: 'agent-1',
    runId: 'run-1',
    provider: 'local_embedded',
    model: 'operza-deterministic-v1',
    inputTokens: 12,
    outputTokens: 6,
    estimatedCostMicrocents: 1234
  });

  assert.equal(usage.id, 'usage-1');
  const rollup = tx.calls.find((call) => call.sql.includes('INSERT INTO ai_agency_usage_monthly'));
  assert.ok(rollup);
  assert.match(rollup.sql, /ON CONFLICT \(agency_id, month_start\) DO UPDATE/);
  assert.deepEqual(rollup.params, ['agency-1', 12, 6, 0, 0, 1234]);
});

test('agency AI usage summary combines persistent spend with saved budget policy', async () => {
  const tx = fakeTx(async (sql) => {
    if (sql.includes('FROM ai_agency_ai_budgets')) {
      return { rows: [{
        monthly_budget_microcents: '100000000',
        alert_threshold_percent: 75,
        hard_limit: true,
        updated_by: 'owner-1',
        updated_at: '2026-12-17T00:00:00.000Z'
      }] };
    }
    if (sql.includes('FROM ai_agency_usage_monthly')) {
      return { rows: [{
        month_start: '2026-12-01',
        input_tokens: '1000',
        output_tokens: '400',
        embedding_tokens: '50',
        voice_seconds: '30',
        cost_microcents: '25000000',
        events: '9'
      }] };
    }
    throw new Error('Unexpected SQL: ' + sql);
  });
  const summary = await createAi2Repository().getAgencyAiUsageSummary(tx);
  assert.equal(summary.monthlyBudgetMicrocents, 100000000);
  assert.equal(summary.spentMicrocents, 25000000);
  assert.equal(summary.remainingMicrocents, 75000000);
  assert.equal(summary.usagePercent, 25);
  assert.equal(summary.alertThresholdPercent, 75);
  assert.equal(summary.hardLimit, true);
  assert.equal(summary.events, 9);
});

test('agency AI budget rejects non-integer and out-of-range policies', async () => {
  const tx = fakeTx(async () => ({ rows: [] }));
  const repo = createAi2Repository();
  await assert.rejects(
    () => repo.setAgencyAiBudget(tx, { monthlyBudgetMicrocents: 1.5 }),
    (error) => error.code === 'INVALID_AI_BUDGET'
  );
  await assert.rejects(
    () => repo.setAgencyAiBudget(tx, { monthlyBudgetMicrocents: 1000, alertThresholdPercent: 101 }),
    (error) => error.code === 'INVALID_AI_ALERT_THRESHOLD'
  );
  assert.equal(tx.calls.length, 0);
});

test('agency AI budget stores exact policy and returns the updated rollup', async () => {
  const tx = fakeTx(async (sql, params) => {
    if (sql.includes('INSERT INTO ai_agency_ai_budgets')) {
      return { rows: [] };
    }
    if (sql.includes('FROM ai_agency_ai_budgets')) {
      return { rows: [{
        monthly_budget_microcents: String(params[0] || 25000000),
        alert_threshold_percent: 90,
        hard_limit: false
      }] };
    }
    if (sql.includes('FROM ai_agency_usage_monthly')) {
      return { rows: [{
        month_start: '2026-12-01',
        cost_microcents: '0',
        input_tokens: '0',
        output_tokens: '0',
        embedding_tokens: '0',
        voice_seconds: '0',
        events: '0'
      }] };
    }
    throw new Error('Unexpected SQL: ' + sql);
  });
  const summary = await createAi2Repository().setAgencyAiBudget(tx, {
    monthlyBudgetMicrocents: 25000000,
    alertThresholdPercent: 90,
    hardLimit: false,
    updatedBy: 'owner-1'
  });
  const write = tx.calls.find((call) => call.sql.includes('INSERT INTO ai_agency_ai_budgets'));
  assert.deepEqual(write.params, ['agency-1', 25000000, 90, false, 'owner-1']);
  assert.equal(summary.monthlyBudgetMicrocents, 25000000);
  assert.equal(summary.hardLimit, false);
});
