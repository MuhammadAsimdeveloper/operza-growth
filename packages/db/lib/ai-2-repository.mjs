/**
 * ============================================================================
 * Operza AI Automation & Agents 2.0 Repository — TenantTx & FORCE RLS
 * ============================================================================
 */

import { randomUUID } from 'node:crypto';

function parseJson(val, fallback) {
  if (val == null) return fallback;
  return typeof val === 'string' ? JSON.parse(val) : val;
}

export function createAi2Repository() {
  return {
    async createAgent(tx, {
      name,
      persona = 'executive',
      systemPrompt = '',
      provider = 'gemini',
      model = 'gemini-1.5-flash',
      maxSteps = 6,
      maxTokensPerRun = 4096,
      allowedTools = [],
      knowledgeBaseIds = [],
      guardrails = {},
      status = 'active',
      createdBy = null
    }) {
      const id = randomUUID();
      const res = await tx.query(
        `INSERT INTO ai_agents (
          id, agency_id, location_id, name, persona, system_prompt,
          provider, model, max_steps, max_tokens_per_run,
          allowed_tools, knowledge_base_ids, guardrails, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb, $14)
        RETURNING *`,
        [
          id, tx.agencyId, tx.locationId, name, persona, systemPrompt,
          provider, model, Math.min(25, Math.max(1, Number(maxSteps) || 6)),
          Math.max(128, Number(maxTokensPerRun) || 4096),
          JSON.stringify(allowedTools), JSON.stringify(knowledgeBaseIds),
          JSON.stringify(guardrails), status
        ]
      );
      const agent = res.rows[0];
      await tx.query(
        `INSERT INTO ai_agent_versions (
          agency_id, location_id, agent_id, version, configuration, created_by
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [
          tx.agencyId,
          tx.locationId,
          agent.id,
          Math.max(1, Number(agent.version) || 1),
          JSON.stringify({
            name: agent.name,
            persona: agent.persona,
            systemPrompt: agent.system_prompt,
            provider: agent.provider,
            model: agent.model,
            maxSteps: agent.max_steps,
            maxTokensPerRun: agent.max_tokens_per_run,
            allowedTools: parseJson(agent.allowed_tools, []),
            knowledgeBaseIds: [],
            guardrails: {
              requireApprovalForExternalActions: agent.guardrails?.requireApprovalForExternalActions !== false
            },
            status: agent.status
          }),
          createdBy
        ]
      );
      return agent;
    },

    async getAgent(tx, { id } = {}) {
      if (!id) return null;
      const res = await tx.query(
        `SELECT * FROM ai_agents WHERE agency_id = $1 AND location_id = $2 AND id = $3 LIMIT 1`,
        [tx.agencyId, tx.locationId, id]
      );
      return res.rows[0] || null;
    },

    async listAgents(tx) {
      const res = await tx.query(
        `SELECT id, agency_id, location_id, name, persona, provider, model, max_steps, max_tokens_per_run, allowed_tools, status, version, created_at, updated_at
         FROM ai_agents WHERE agency_id = $1 AND location_id = $2 ORDER BY created_at DESC`,
        [tx.agencyId, tx.locationId]
      );
      return res.rows;
    },

    async createRunWithPlan(tx, {
      agentId = null,
      userId = null,
      sessionId = randomUUID(),
      provider = 'local_embedded',
      model = 'operza-deterministic-v1',
      objective,
      steps = [],
      riskClassification = 'low',
      validated = true
    }) {
      const runId = randomUUID();
      const runRes = await tx.query(
        `INSERT INTO ai_runs (
          id, agency_id, location_id, agent_id, user_id, session_id,
          provider, model, status, steps_count
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'running', $9)
        RETURNING *`,
        [runId, tx.agencyId, tx.locationId, agentId, userId, sessionId, provider, model, steps.length]
      );
      const planId = randomUUID();
      const planRes = await tx.query(
        `INSERT INTO ai_agent_plans (
          id, agency_id, location_id, run_id, objective, steps_json,
          risk_classification, validated, status
        ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
        RETURNING *`,
        [planId, tx.agencyId, tx.locationId, runId, objective, JSON.stringify(steps), riskClassification, Boolean(validated), validated ? 'validated' : 'draft']
      );
      return { run: runRes.rows[0], plan: planRes.rows[0] };
    },

    async createExecutionRun(tx, {
      agentId,
      userId,
      provider,
      model,
      sessionId = randomUUID()
    } = {}) {
      const runId = randomUUID();
      const res = await tx.query(
        `INSERT INTO ai_runs (
          id, agency_id, location_id, agent_id, user_id, session_id,
          provider, model, status, steps_count
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'running', 0)
        RETURNING *`,
        [runId, tx.agencyId, tx.locationId, agentId, userId, sessionId, provider, model]
      );
      return res.rows[0];
    },

    async finishExecutionRun(tx, {
      runId,
      status,
      stepsCount = 0,
      inputTokens = 0,
      outputTokens = 0,
      estimatedCostMicrocents = 0,
      durationMs = 0,
      errorCode = null,
      citations = []
    } = {}) {
      const allowedStatuses = new Set(['completed', 'failed', 'budget_exceeded', 'cancelled', 'awaiting_approval']);
      const safeStatus = allowedStatuses.has(status) ? status : 'failed';
      const res = await tx.query(
        `UPDATE ai_runs
         SET status = $4, steps_count = $5, input_tokens = $6, output_tokens = $7,
             estimated_cost_microcents = $8, duration_ms = $9, error_code = $10,
             citations = $11::jsonb, finished_at = now()
         WHERE agency_id = $1 AND location_id = $2 AND id = $3
         RETURNING *`,
        [
          tx.agencyId, tx.locationId, runId, safeStatus,
          Math.max(0, Number(stepsCount) || 0),
          Math.max(0, Number(inputTokens) || 0),
          Math.max(0, Number(outputTokens) || 0),
          Math.max(0, Number(estimatedCostMicrocents) || 0),
          Math.max(0, Math.floor(Number(durationMs) || 0)),
          errorCode ? String(errorCode).slice(0, 120) : null,
          JSON.stringify(Array.isArray(citations) ? citations : [])
        ]
      );
      return res.rows[0] || null;
    },

    async recordToolCall(tx, {
      runId,
      toolName,
      riskLevel = 'read_only',
      idempotencyKey,
      inputDigest = null,
      status,
      code = null,
      durationMs = 0
    } = {}) {
      const allowedStatuses = new Set(['allowed', 'proposal_required', 'denied', 'executed', 'failed']);
      const safeStatus = allowedStatuses.has(status) ? status : 'failed';
      const requiresApproval = safeStatus === 'proposal_required' && /^[a-f0-9]{64}$/i.test(String(inputDigest || ''));
      const res = await tx.query(
        `INSERT INTO ai_tool_calls (
          id, agency_id, location_id, run_id, tool_name, risk_level,
          idempotency_key, status, input_summary, output_summary, duration_ms,
          input_digest, approval_status, approval_expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12,
          CASE WHEN $13 THEN 'pending' ELSE 'not_required' END,
          CASE WHEN $13 THEN now() + interval '15 minutes' ELSE NULL END)
        RETURNING id, tool_name, risk_level, status, duration_ms, input_digest,
                  approval_status, approval_expires_at, created_at`,
        [
          randomUUID(), tx.agencyId, tx.locationId, runId,
          String(toolName || 'unknown').slice(0, 180),
          String(riskLevel || 'read_only').slice(0, 80),
          String(idempotencyKey || randomUUID()).slice(0, 200),
          safeStatus,
          JSON.stringify({ toolName: String(toolName || 'unknown').slice(0, 180) }),
          JSON.stringify({ code: code ? String(code).slice(0, 120) : null }),
          Math.max(0, Math.floor(Number(durationMs) || 0)),
          /^[a-f0-9]{64}$/i.test(String(inputDigest || '')) ? String(inputDigest).toLowerCase() : null,
          requiresApproval
        ]
      );
      return res.rows[0];
    },

    async approveToolCall(tx, { id, approvedBy, note = '' } = {}) {
      const result = await tx.query(
        `UPDATE ai_tool_calls
         SET approval_status = 'approved',
             approved_by = $4,
             approved_at = now(),
             approval_note = $5
         WHERE agency_id = $1 AND location_id = $2 AND id = $3
           AND status = 'proposal_required'
           AND approval_status = 'pending'
           AND approval_expires_at > now()
           AND input_digest IS NOT NULL
         RETURNING id, run_id, tool_name, risk_level, input_digest,
                   approval_status, approved_by, approved_at, approval_expires_at`,
        [tx.agencyId, tx.locationId, id, approvedBy, String(note || '').trim().slice(0, 500)]
      );
      return result.rows[0] || null;
    },

    async rejectToolCall(tx, { id, rejectedBy, note = '' } = {}) {
      const result = await tx.query(
        `UPDATE ai_tool_calls
         SET approval_status = 'rejected', approved_by = $4,
             approved_at = now(), approval_note = $5
         WHERE agency_id = $1 AND location_id = $2 AND id = $3
           AND status = 'proposal_required'
           AND approval_status = 'pending'
         RETURNING id, run_id, tool_name, risk_level, approval_status, approved_by, approved_at`,
        [tx.agencyId, tx.locationId, id, rejectedBy, String(note || '').trim().slice(0, 500)]
      );
      return result.rows[0] || null;
    },

    async consumeToolCallApprovals(tx, { ids = [], agentId } = {}) {
      const safeIds = Array.isArray(ids)
        ? [...new Set(ids.filter((id) => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id)))].slice(0, 20)
        : [];
      if (!safeIds.length || !agentId) return [];
      const result = await tx.query(
        `UPDATE ai_tool_calls AS calls
         SET approval_status = 'consumed', approval_consumed_at = now()
         FROM ai_runs AS runs
         WHERE calls.agency_id = $1 AND calls.location_id = $2
           AND calls.id = ANY($3::uuid[])
           AND calls.run_id = runs.id
           AND runs.agency_id = calls.agency_id
           AND runs.location_id = calls.location_id
           AND runs.agent_id = $4
           AND calls.status = 'proposal_required'
           AND calls.approval_status = 'approved'
           AND calls.approval_expires_at > now()
           AND calls.input_digest IS NOT NULL
         RETURNING calls.tool_name, calls.input_digest, calls.approved_by`,
        [tx.agencyId, tx.locationId, safeIds, agentId]
      );
      return result.rows.map((row) => ({
        toolId: row.tool_name,
        inputDigest: row.input_digest,
        status: 'approved',
        approvedByActorId: row.approved_by
      }));
    },

    async recordUsageEvent(tx, {
      userId = null,
      agentId = null,
      runId = null,
      provider,
      model,
      requestType = 'chat',
      inputTokens = 0,
      outputTokens = 0,
      embeddingTokens = 0,
      voiceSeconds = 0,
      estimatedCostMicrocents = 0,
      actualProviderCostMicrocents = null,
      status = 'recorded'
    } = {}) {
      const safeType = ['chat', 'embedding', 'tool', 'voice'].includes(requestType) ? requestType : 'chat';
      const safeStatus = ['recorded', 'blocked_budget', 'failed'].includes(status) ? status : 'recorded';
      const res = await tx.query(
        `INSERT INTO ai_usage_events (
          id, agency_id, location_id, user_id, agent_id, run_id, provider, model,
          request_type, input_tokens, output_tokens, embedding_tokens, voice_seconds,
          estimated_cost_microcents, actual_provider_cost_microcents, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
        RETURNING id, request_type, input_tokens, output_tokens, estimated_cost_microcents, status, created_at`,
        [
          randomUUID(), tx.agencyId, tx.locationId, userId, agentId, runId,
          String(provider || 'unknown').slice(0, 80),
          String(model || 'unknown').slice(0, 180),
          safeType,
          Math.max(0, Math.floor(Number(inputTokens) || 0)),
          Math.max(0, Math.floor(Number(outputTokens) || 0)),
          Math.max(0, Math.floor(Number(embeddingTokens) || 0)),
          Math.max(0, Math.floor(Number(voiceSeconds) || 0)),
          Math.max(0, Math.floor(Number(estimatedCostMicrocents) || 0)),
          actualProviderCostMicrocents == null ? null : Math.max(0, Math.floor(Number(actualProviderCostMicrocents) || 0)),
          safeStatus
        ]
      );
      await tx.query(
        `INSERT INTO ai_agency_usage_monthly (
          agency_id, month_start, input_tokens, output_tokens, embedding_tokens,
          voice_seconds, cost_microcents, events
        ) VALUES ($1, date_trunc('month', now())::date, $2, $3, $4, $5, $6, 1)
        ON CONFLICT (agency_id, month_start) DO UPDATE SET
          input_tokens = ai_agency_usage_monthly.input_tokens + EXCLUDED.input_tokens,
          output_tokens = ai_agency_usage_monthly.output_tokens + EXCLUDED.output_tokens,
          embedding_tokens = ai_agency_usage_monthly.embedding_tokens + EXCLUDED.embedding_tokens,
          voice_seconds = ai_agency_usage_monthly.voice_seconds + EXCLUDED.voice_seconds,
          cost_microcents = ai_agency_usage_monthly.cost_microcents + EXCLUDED.cost_microcents,
          events = ai_agency_usage_monthly.events + 1,
          updated_at = now()`,
        [
          tx.agencyId,
          Math.max(0, Math.floor(Number(inputTokens) || 0)),
          Math.max(0, Math.floor(Number(outputTokens) || 0)),
          Math.max(0, Math.floor(Number(embeddingTokens) || 0)),
          Math.max(0, Math.floor(Number(voiceSeconds) || 0)),
          Math.max(0, Math.floor(Number(actualProviderCostMicrocents ?? estimatedCostMicrocents) || 0))
        ]
      );
      return res.rows[0];
    },

    async getAgencyAiUsageSummary(tx) {
      const [budgetResult, usageResult] = await Promise.all([
        tx.query(
          `SELECT monthly_budget_microcents, alert_threshold_percent, hard_limit, updated_by, updated_at
           FROM ai_agency_ai_budgets WHERE agency_id = $1 LIMIT 1`,
          [tx.agencyId]
        ),
        tx.query(
          `SELECT month_start, input_tokens, output_tokens, embedding_tokens, voice_seconds,
                  cost_microcents, events
           FROM ai_agency_usage_monthly
           WHERE agency_id = $1 AND month_start = date_trunc('month', now())::date
           LIMIT 1`,
          [tx.agencyId]
        )
      ]);
      const budget = budgetResult.rows[0] || {
        monthly_budget_microcents: 50000000,
        alert_threshold_percent: 80,
        hard_limit: true,
        updated_by: null,
        updated_at: null
      };
      const usage = usageResult.rows[0] || {
        month_start: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)),
        input_tokens: 0,
        output_tokens: 0,
        embedding_tokens: 0,
        voice_seconds: 0,
        cost_microcents: 0,
        events: 0
      };
      const monthlyBudgetMicrocents = Number(budget.monthly_budget_microcents);
      const spentMicrocents = Number(usage.cost_microcents);
      return {
        month: String(usage.month_start).slice(0, 7),
        monthlyBudgetMicrocents,
        spentMicrocents,
        remainingMicrocents: Math.max(0, monthlyBudgetMicrocents - spentMicrocents),
        usagePercent: monthlyBudgetMicrocents > 0 ? Math.round((spentMicrocents / monthlyBudgetMicrocents) * 10000) / 100 : 0,
        alertThresholdPercent: Number(budget.alert_threshold_percent),
        hardLimit: Boolean(budget.hard_limit),
        inputTokens: Number(usage.input_tokens),
        outputTokens: Number(usage.output_tokens),
        embeddingTokens: Number(usage.embedding_tokens),
        voiceSeconds: Number(usage.voice_seconds),
        events: Number(usage.events),
        updatedBy: budget.updated_by || null,
        updatedAt: budget.updated_at || null
      };
    },

    async setAgencyAiBudget(tx, {
      monthlyBudgetMicrocents,
      alertThresholdPercent = 80,
      hardLimit = true,
      updatedBy = null
    } = {}) {
      const budget = Number(monthlyBudgetMicrocents);
      const threshold = Number(alertThresholdPercent);
      if (!Number.isSafeInteger(budget) || budget < 0 || budget > 9_000_000_000_000) {
        throw Object.assign(new Error('Monthly AI budget must be a non-negative integer in microcents.'), { code: 'INVALID_AI_BUDGET' });
      }
      if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100) {
        throw Object.assign(new Error('AI budget alert threshold must be between 1 and 100.'), { code: 'INVALID_AI_ALERT_THRESHOLD' });
      }
      await tx.query(
        `INSERT INTO ai_agency_ai_budgets (
          agency_id, monthly_budget_microcents, alert_threshold_percent, hard_limit, updated_by, updated_at
        ) VALUES ($1, $2, $3, $4, $5, now())
        ON CONFLICT (agency_id) DO UPDATE SET
          monthly_budget_microcents = EXCLUDED.monthly_budget_microcents,
          alert_threshold_percent = EXCLUDED.alert_threshold_percent,
          hard_limit = EXCLUDED.hard_limit,
          updated_by = EXCLUDED.updated_by,
          updated_at = now()`,
        [tx.agencyId, budget, threshold, Boolean(hardLimit), updatedBy]
      );
      return this.getAgencyAiUsageSummary(tx);
    },

    async listRuns(tx, { limit = 50 } = {}) {
      const res = await tx.query(
        `SELECT id, agent_id, user_id, provider, model, status, steps_count, input_tokens, output_tokens, estimated_cost_microcents, duration_ms, error_code, created_at, finished_at
         FROM ai_runs WHERE agency_id = $1 AND location_id = $2 ORDER BY created_at DESC LIMIT $3`,
        [tx.agencyId, tx.locationId, Math.min(200, Math.max(1, Number(limit) || 50))]
      );
      return res.rows;
    },

    async updateAgent(tx, {
      id,
      expectedVersion,
      name,
      persona = 'executive',
      systemPrompt = '',
      provider,
      model,
      maxSteps = 6,
      maxTokensPerRun = 4096,
      allowedTools = [],
      knowledgeBaseIds = [],
      guardrails = {},
      status = 'active',
      updatedBy = null
    } = {}) {
      if (!id || !Number.isInteger(Number(expectedVersion)) || Number(expectedVersion) < 1) {
        throw Object.assign(new Error('Agent ID and expected version are required.'), { code: 'INVALID_AGENT_VERSION' });
      }
      if (!['draft', 'active', 'disabled'].includes(status)) {
        throw Object.assign(new Error('Agent status is invalid.'), { code: 'INVALID_AGENT_STATUS' });
      }
      const result = await tx.query(
        `UPDATE ai_agents
         SET name = $4, persona = $5, system_prompt = $6, provider = $7, model = $8,
             max_steps = $9, max_tokens_per_run = $10, allowed_tools = $11::jsonb,
             knowledge_base_ids = $12::jsonb, guardrails = $13::jsonb,
             status = $14, version = version + 1, updated_at = now()
         WHERE agency_id = $1 AND location_id = $2 AND id = $3 AND version = $15
         RETURNING *`,
        [
          tx.agencyId, tx.locationId, id,
          String(name || '').trim().slice(0, 80),
          String(persona || 'executive').trim().slice(0, 60),
          String(systemPrompt || '').slice(0, 20_000),
          String(provider || '').slice(0, 80),
          String(model || '').slice(0, 180),
          Math.min(25, Math.max(1, Number(maxSteps) || 6)),
          Math.min(8192, Math.max(128, Number(maxTokensPerRun) || 4096)),
          JSON.stringify(Array.isArray(allowedTools) ? allowedTools : []),
          JSON.stringify(Array.isArray(knowledgeBaseIds) ? knowledgeBaseIds : []),
          JSON.stringify(guardrails && typeof guardrails === 'object' ? guardrails : {}),
          status,
          Number(expectedVersion)
        ]
      );
      const agent = result.rows[0] || null;
      if (!agent) return null;

      await tx.query(
        `INSERT INTO ai_agent_versions (
          agency_id, location_id, agent_id, version, configuration, created_by
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [
          tx.agencyId, tx.locationId, agent.id, agent.version,
          JSON.stringify({
            name: agent.name,
            persona: agent.persona,
            systemPrompt: agent.system_prompt,
            provider: agent.provider,
            model: agent.model,
            maxSteps: agent.max_steps,
            maxTokensPerRun: agent.max_tokens_per_run,
            allowedTools: parseJson(agent.allowed_tools, []),
            knowledgeBaseIds: [],
            guardrails: {
              requireApprovalForExternalActions: agent.guardrails?.requireApprovalForExternalActions !== false
            },
            status: agent.status
          }),
          updatedBy
        ]
      );
      return agent;
    },

    async listAgentVersions(tx, { agentId } = {}) {
      if (!agentId) return [];
      const res = await tx.query(
        `SELECT id, version, configuration, created_by, created_at
         FROM ai_agent_versions
         WHERE agency_id = $1 AND location_id = $2 AND agent_id = $3
         ORDER BY version DESC`,
        [tx.agencyId, tx.locationId, agentId]
      );
      return res.rows;
    },

    async getRunDetail(tx, { id } = {}) {
      if (!id) return null;
      const runResult = await tx.query(
        `SELECT id, agent_id, user_id, session_id, provider, model, status,
                steps_count, input_tokens, output_tokens, estimated_cost_microcents,
                duration_ms, error_code, citations, created_at, finished_at
         FROM ai_runs
         WHERE agency_id = $1 AND location_id = $2 AND id = $3
         LIMIT 1`,
        [tx.agencyId, tx.locationId, id]
      );
      const run = runResult.rows[0];
      if (!run) return null;

      const [planResult, toolResult, usageResult] = await Promise.all([
        tx.query(
          `SELECT id, objective, steps_json, dependencies_json, risk_classification,
                  validated, status, created_at, updated_at
           FROM ai_agent_plans
           WHERE agency_id = $1 AND location_id = $2 AND run_id = $3
           ORDER BY created_at ASC LIMIT 1`,
          [tx.agencyId, tx.locationId, id]
        ),
        tx.query(
          `SELECT id, tool_name, risk_level, idempotency_key, status,
                  input_summary, output_summary, duration_ms, input_digest,
                  approval_status, approved_by, approved_at, approval_expires_at,
                  approval_consumed_at, approval_note, created_at
           FROM ai_tool_calls
           WHERE agency_id = $1 AND location_id = $2 AND run_id = $3
           ORDER BY created_at ASC`,
          [tx.agencyId, tx.locationId, id]
        ),
        tx.query(
          `SELECT id, provider, model, request_type, input_tokens, output_tokens,
                  embedding_tokens, voice_seconds, estimated_cost_microcents,
                  actual_provider_cost_microcents, status, created_at
           FROM ai_usage_events
           WHERE agency_id = $1 AND location_id = $2 AND run_id = $3
           ORDER BY created_at ASC`,
          [tx.agencyId, tx.locationId, id]
        )
      ]);

      return {
        run,
        plan: planResult.rows[0] || null,
        toolCalls: toolResult.rows,
        usage: usageResult.rows
      };
    },

    async createMemory(tx, {
      scope = 'user',
      userId = null,
      agentId = null,
      memoryKey,
      content,
      consentGranted = true,
      expiresAt = null
    }) {
      if (!consentGranted) {
        throw Object.assign(new Error('Consent required for AI memory'), { code: 'MEMORY_CONSENT_REQUIRED' });
      }
      const res = await tx.query(
        `INSERT INTO ai_agent_memories (
          id, agency_id, location_id, scope, user_id, agent_id, memory_key, content, consent_granted, expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9)
        RETURNING *`,
        [randomUUID(), tx.agencyId, tx.locationId, scope, scope === 'user' ? String(userId) : null, agentId, memoryKey, content, expiresAt ? new Date(expiresAt) : null]
      );
      return res.rows[0];
    },

    async listMemories(tx, { userId = null } = {}) {
      const res = await tx.query(
        `SELECT id, scope, user_id, agent_id, memory_key, content, expires_at, created_at
         FROM ai_agent_memories
         WHERE agency_id = $1 AND location_id = $2
           AND (expires_at IS NULL OR expires_at > now())
           AND (scope = 'agency' OR (scope = 'user' AND user_id = $3))
         ORDER BY created_at DESC`,
        [tx.agencyId, tx.locationId, userId ? String(userId) : '']
      );
      return res.rows;
    },

    async createDelegation(tx, { parentRunId, specialistType, depth = 1, parentAgentId = null }) {
      const res = await tx.query(
        `INSERT INTO ai_delegations (
          id, agency_id, location_id, parent_run_id, parent_agent_id, specialist_type, depth, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'queued')
        RETURNING *`,
        [randomUUID(), tx.agencyId, tx.locationId, parentRunId, parentAgentId, specialistType, depth]
      );
      return res.rows[0];
    },

    async recordEvalRun(tx, evalResult) {
      const res = await tx.query(
        `INSERT INTO ai_eval_runs (
          id, agency_id, location_id, dataset_version, provider, model,
          passed, total_cases, passed_cases, failed_cases, metrics
        ) VALUES ($1, $2, $3, $4, 'local_embedded', 'operza-deterministic-v1', $5, $6, $7, $8, $9::jsonb)
        RETURNING *`,
        [
          randomUUID(), tx.agencyId, tx.locationId, evalResult.datasetVersion,
          evalResult.passed, evalResult.totalCases, evalResult.passedCases, evalResult.failedCases,
          JSON.stringify(parseJson(evalResult.results, []))
        ]
      );
      return res.rows[0];
    }
  };
}
