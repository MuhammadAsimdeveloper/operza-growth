/**
 * ============================================================================
 * Operza AI Automation & Agents 2.0 Router — TenantTx & FORCE RLS Boundary
 * ============================================================================
 */

import { runInTenantTx } from '../../../packages/db/lib/tenant-tx.mjs';
import { createAi2Repository } from '../../../packages/db/lib/ai-2-repository.mjs';
import { createModelRouterV2, MODEL_READINESS } from '../../../packages/platform-core/src/ai/model-router-v2.mjs';
import { SPECIALIZED_AGENTS, validateAgentPlan } from '../../../packages/platform-core/src/ai/agent-orchestrator-v2.mjs';
import { runAiEvaluationSuiteV2 } from '../../../packages/platform-core/src/ai/eval-suite-v2.mjs';
import { checkActorPermission } from '../../../packages/platform-core/src/security/route-authz.mjs';
import { exportAgentBundle, validateAgentImport } from '../../../packages/platform-core/src/ai/agent-transfer.mjs';
import { validateVoiceAgentConfig } from '../../../packages/platform-core/src/ai/voice-agent-config.mjs';

const ai2Repo = createAi2Repository();
function gatewayModels(ctx) { return ctx.aiProviderGateway?.listModels?.() || []; }

function listExecutableAgentModels(ctx) {
  const gateway = ctx.aiProviderGateway;
  if (gateway && typeof gateway.listModels === 'function') {
    const readinessByStatus = {
      configured: MODEL_READINESS.CONFIGURED,
      credential_verified: MODEL_READINESS.CONNECTION_TESTED,
      sandbox_verified: MODEL_READINESS.CAPABILITY_VERIFIED,
      production_connected: MODEL_READINESS.OPERATIONALLY_VERIFIED
    };
    return gateway.listModels()
      .filter(model => model?.capabilities?.textGeneration)
      .map(model => {
        const readiness = model.available
          ? (readinessByStatus[model.providerStatus] || MODEL_READINESS.CONFIGURED)
          : MODEL_READINESS.UNAVAILABLE;
        return {
          ...model,
          modelId: model.id,
          readiness,
          available: Boolean(model.available)
        };
      });
  }

  // Test-only/legacy adapter compatibility. Production server context always
  // supplies the executable provider gateway.
  const legacy = ctx.modelRouter?.listModels?.() || [];
  return legacy.map(model => ({
    ...model,
    available: model.readiness !== MODEL_READINESS.UNAVAILABLE
  }));
}
const modelRouter = createModelRouterV2({
  initialReadiness: {
    'gpt-4o-mini': process.env.OPENAI_API_KEY ? MODEL_READINESS.CONFIGURED : MODEL_READINESS.UNAVAILABLE
  }
});

export async function handleAi2Routes(req, res, ctx) {
  const { method, pathname, actor, agency, activeLocation, pgPool, readBody, sendJson, auditLog, costGovernance } = ctx;

  if (!pathname.startsWith('/api/ai/v2/')) {
    return false;
  }

  const subPath = pathname.replace(/^\/api\/ai\/v2/, '');
  if (!agency?.id || !activeLocation?.id || !actor) {
    sendJson(res, 401, { error: 'Authenticated agency and location context required', code: 'TENANT_CONTEXT_REQUIRED' });
    return true;
  }
  const tenantCtx = {
    agencyId: agency?.id,
    locationId: activeLocation?.id,
    actorId: actor?.user?.id || actor?.id || 'system'
  };

  if (method === 'GET' && subPath === '/models') {
    if (!checkActorPermission(actor, 'ai:read', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI read permission required', code: 'FORBIDDEN' });
      return true;
    }
    sendJson(res, 200, { models: listExecutableAgentModels(ctx) });
    return true;
  }

  if (method === 'GET' && subPath === '/specialists') {
    if (!checkActorPermission(actor, 'ai:read', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI read permission required', code: 'FORBIDDEN' });
      return true;
    }
    sendJson(res, 200, { specialists: Object.values(SPECIALIZED_AGENTS) });
    return true;
  }

  if ((method === 'GET' && (subPath === '/usage' || subPath === '/budget')) ||
      (method === 'PUT' && subPath === '/budget')) {
    const requiredPermission = method === 'PUT' ? 'ai:governance:manage' : 'ai:read';
    if (!checkActorPermission(actor, requiredPermission, method === 'GET' ? ['ai:agents:manage'] : [])) {
      sendJson(res, 403, { error: 'AI governance permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 503, { error: 'Durable AI usage governance requires PostgreSQL.', code: 'AI_GOVERNANCE_STORAGE_UNAVAILABLE' });
      return true;
    }
    try {
      if (method === 'PUT') {
        const body = await readBody(req);
        const governance = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.setAgencyAiBudget(tx, {
          monthlyBudgetMicrocents: body?.monthlyBudgetMicrocents,
          alertThresholdPercent: body?.alertThresholdPercent ?? 80,
          hardLimit: body?.hardLimit !== false,
          updatedBy: tenantCtx.actorId
        }));
        costGovernance?.setTenantMonthlyBudget?.({
          agencyId: agency.id,
          locationId: activeLocation.id,
          budgetMicrocents: governance.hardLimit ? governance.monthlyBudgetMicrocents : Number.MAX_SAFE_INTEGER
        });
        auditLog?.('ai.v2.agency_budget_updated', actor, {
          monthlyBudgetMicrocents: governance.monthlyBudgetMicrocents,
          hardLimit: governance.hardLimit
        });
        sendJson(res, 200, { governance });
        return true;
      }
      const governance = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.getAgencyAiUsageSummary(tx));
      sendJson(res, 200, { governance, persistence: { mode: 'postgres', available: true, scope: 'agency' } });
      return true;
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'AI governance request failed.', code: error.code || 'AI_GOVERNANCE_ERROR' });
      return true;
    }
  }

  const voiceAgentMatch = subPath.match(/^\/voice-agents(?:\/([a-zA-Z0-9_-]{1,120})(?:\/(test|activate))?)?$/);
  if (voiceAgentMatch) {
    if (!checkActorPermission(actor, method === 'GET' ? 'ai:read' : 'ai:agents:manage', method === 'GET' ? ['ai:agents:manage'] : [])) {
      sendJson(res, 403, { error: 'Voice Agent management permission required.', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 503, { error: 'Voice Agent configuration requires durable PostgreSQL storage.', code: 'AI_STUDIO_STORAGE_UNAVAILABLE' });
      return true;
    }
    const voiceId = voiceAgentMatch[1] || null;
    const action = voiceAgentMatch[2] || null;

    if (method === 'GET' && !voiceId) {
      const agents = await runInTenantTx(pgPool, tenantCtx, async tx => {
        const result = await tx.query(
          `SELECT id, name, description, system_prompt, provider, model, voice_id,
                  language, channel, status, enabled_features, handoff_policy,
                  allowed_tools, version, created_by, created_at, updated_at
           FROM ai_voice_agents
           WHERE agency_id = $1 AND location_id = $2
           ORDER BY updated_at DESC LIMIT 100`,
          [tx.agencyId, tx.locationId]
        );
        return result.rows;
      });
      const gatewayModels = ctx.aiProviderGateway?.listModels?.() || [];
      sendJson(res, 200, {
        voiceAgents: agents,
        textModels: gatewayModels.filter(item => item.capabilities?.textGeneration),
        audioModels: gatewayModels.filter(item =>
          item.capabilities?.audioInput || item.capabilities?.audioOutput
        ),
        channels: {
          web: Boolean(ctx.voiceChannelAdapters?.web?.available),
          phone: Boolean(ctx.voiceChannelAdapters?.phone?.available),
          sip: Boolean(ctx.voiceChannelAdapters?.sip?.available),
          whatsapp: Boolean(ctx.voiceChannelAdapters?.whatsapp?.available)
        }
      });
      return true;
    }

    if (method === 'POST' && !voiceId) {
      const body = await readBody(req);
      const validation = validateVoiceAgentConfig({ ...body, status: 'draft' }, {
        models: (ctx.aiProviderGateway?.listModels?.() || []),
        toolIds: (ctx.toolRegistry?.listTools?.() || []).map(tool => tool.id),
        channelAdapters: ctx.voiceChannelAdapters || {}
      });
      if (!validation.valid) {
        sendJson(res, 400, { error: 'Voice Agent configuration is invalid.', code: 'INVALID_VOICE_AGENT', details: validation.errors });
        return true;
      }
      try {
        const config = validation.value;
        const result = await runInTenantTx(pgPool, tenantCtx, tx => tx.query(
          `INSERT INTO ai_voice_agents (
            agency_id, location_id, name, description, system_prompt, provider,
            model, voice_id, language, channel, status, enabled_features,
            handoff_policy, allowed_tools, created_by
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11::jsonb,$12::jsonb,$13::jsonb,$14)
          RETURNING id, name, description, system_prompt, provider, model, voice_id,
                    language, channel, status, enabled_features, handoff_policy,
                    allowed_tools, version, created_at, updated_at`,
          [
            tx.agencyId, tx.locationId, config.name, config.description,
            config.systemPrompt, config.provider, config.model, config.voiceId,
            config.language, config.channel, JSON.stringify(config.enabledFeatures),
            JSON.stringify(config.handoffPolicy), JSON.stringify(config.allowedTools),
            tenantCtx.actorId
          ]
        ).then(response => response.rows[0]));
        auditLog?.('ai.v2.voice_agent_created', actor, { voiceAgentId: result.id, channel: result.channel });
        sendJson(res, 201, { voiceAgent: result });
      } catch (error) {
        sendJson(res, 500, { error: 'Voice Agent could not be saved.', code: error.code || 'VOICE_AGENT_CREATE_FAILED' });
      }
      return true;
    }

    if (method === 'PATCH' && voiceId && !action) {
      const body = await readBody(req);
      const existing = await runInTenantTx(pgPool, tenantCtx, async tx => {
        const result = await tx.query(
          `SELECT id, name, description, system_prompt, provider, model, voice_id,
                  language, channel, status, enabled_features, handoff_policy,
                  allowed_tools, version
           FROM ai_voice_agents
           WHERE agency_id = $1 AND location_id = $2 AND id = $3 LIMIT 1`,
          [tx.agencyId, tx.locationId, voiceId]
        );
        return result.rows[0] || null;
      });
      if (!existing) {
        sendJson(res, 404, { error: 'Voice Agent not found in this workspace.', code: 'VOICE_AGENT_NOT_FOUND' });
        return true;
      }
      const parseValue = (value, fallback) => {
        if (typeof value === 'string') { try { return JSON.parse(value); } catch { return fallback; } }
        return value ?? fallback;
      };
      const merged = {
        name: body?.name ?? existing.name,
        description: body?.description ?? existing.description,
        systemPrompt: body?.systemPrompt ?? existing.system_prompt,
        provider: body?.provider ?? existing.provider,
        model: body?.model ?? existing.model,
        voiceId: body?.voiceId ?? existing.voice_id,
        language: body?.language ?? existing.language,
        channel: body?.channel ?? existing.channel,
        status: 'draft',
        enabledFeatures: body?.enabledFeatures ?? parseValue(existing.enabled_features, {}),
        handoffPolicy: body?.handoffPolicy ?? parseValue(existing.handoff_policy, {}),
        allowedTools: body?.allowedTools ?? parseValue(existing.allowed_tools, [])
      };
      const validation = validateVoiceAgentConfig(merged, {
        models: (ctx.aiProviderGateway?.listModels?.() || []),
        toolIds: (ctx.toolRegistry?.listTools?.() || []).map(tool => tool.id),
        channelAdapters: ctx.voiceChannelAdapters || {}
      });
      if (!validation.valid) {
        sendJson(res, 400, { error: 'Voice Agent configuration is invalid.', code: 'INVALID_VOICE_AGENT', details: validation.errors });
        return true;
      }
      const config = validation.value;
      const updated = await runInTenantTx(pgPool, tenantCtx, tx => tx.query(
        `UPDATE ai_voice_agents
         SET name=$4, description=$5, system_prompt=$6, provider=$7, model=$8,
             voice_id=$9, language=$10, channel=$11, status='draft',
             enabled_features=$12::jsonb, handoff_policy=$13::jsonb,
             allowed_tools=$14::jsonb, version=version+1, updated_at=now()
         WHERE agency_id=$1 AND location_id=$2 AND id=$3 AND version=$15
         RETURNING id, name, description, system_prompt, provider, model, voice_id,
                   language, channel, status, enabled_features, handoff_policy,
                   allowed_tools, version, updated_at`,
        [
          tx.agencyId, tx.locationId, voiceId, config.name, config.description,
          config.systemPrompt, config.provider, config.model, config.voiceId,
          config.language, config.channel, JSON.stringify(config.enabledFeatures),
          JSON.stringify(config.handoffPolicy), JSON.stringify(config.allowedTools),
          Number(body?.expectedVersion)
        ]
      ).then(response => response.rows[0] || null));
      if (!updated) {
        sendJson(res, 409, { error: 'Voice Agent version changed. Refresh before saving.', code: 'VOICE_AGENT_VERSION_CONFLICT' });
        return true;
      }
      sendJson(res, 200, { voiceAgent: updated });
      return true;
    }

    if (method === 'POST' && voiceId && action === 'test') {
      const agent = await runInTenantTx(pgPool, tenantCtx, async tx => {
        const result = await tx.query(
          `SELECT id, name, system_prompt, provider, model, voice_id, channel, status
           FROM ai_voice_agents
           WHERE agency_id=$1 AND location_id=$2 AND id=$3 LIMIT 1`,
          [tx.agencyId, tx.locationId, voiceId]
        );
        return result.rows[0] || null;
      });
      if (!agent) {
        sendJson(res, 404, { error: 'Voice Agent not found in this workspace.', code: 'VOICE_AGENT_NOT_FOUND' });
        return true;
      }
      const gateway = ctx.aiProviderGateway;
      const available = gateway?.listModels?.().find(item =>
        item.id === agent.model && item.provider === agent.provider &&
        item.available && item.capabilities?.textGeneration
      );
      if (!available || typeof gateway?.complete !== 'function') {
        sendJson(res, 503, { error: 'The configured provider cannot run a text simulation. This is not a live audio or phone test.', code: 'VOICE_TEST_PROVIDER_UNAVAILABLE' });
        return true;
      }
      const body = await readBody(req);
      const prompt = String(body?.prompt || 'A customer asks about your service. Demonstrate a short, safe first response.').trim().slice(0, 2000);
      let completion;
      try {
        completion = await gateway.complete({
          providerId: agent.provider,
          model: agent.model,
          temperature: 0.3,
          maxTokens: 600,
          messages: [
            { role: 'system', content: String(agent.system_prompt || '').slice(0, 20_000) },
            { role: 'user', content: prompt }
          ]
        });
        if (completion?.usage) {
          await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.recordUsageEvent(tx, {
            userId: tenantCtx.actorId,
            provider: agent.provider,
            model: agent.model,
            requestType: 'chat',
            inputTokens: completion.usage.inputTokens,
            outputTokens: completion.usage.outputTokens,
            estimatedCostMicrocents: completion.usage.estimatedCostMicrocents,
            actualProviderCostMicrocents: completion.usage.actualProviderCostMicrocents
          }));
        }
        sendJson(res, 200, {
          simulationType: 'text_only',
          response: completion.content,
          usage: completion.usage,
          message: 'Text simulation completed. Audio capture, speech synthesis and live channel transport were not tested.'
        });
      } catch (error) {
        sendJson(res, 502, { error: error.message || 'Voice Agent text simulation failed.', code: error.code || 'VOICE_TEST_FAILED' });
      }
      return true;
    }

    if (method === 'POST' && voiceId && action === 'activate') {
      const agent = await runInTenantTx(pgPool, tenantCtx, async tx => {
        const result = await tx.query(
          `SELECT id, name, description, system_prompt, provider, model,
                  voice_id, language, channel, status, enabled_features,
                  handoff_policy, allowed_tools
           FROM ai_voice_agents
           WHERE agency_id=$1 AND location_id=$2 AND id=$3 LIMIT 1`,
          [tx.agencyId, tx.locationId, voiceId]
        );
        return result.rows[0] || null;
      });
      if (!agent) {
        sendJson(res, 404, { error: 'Voice Agent not found in this workspace.', code: 'VOICE_AGENT_NOT_FOUND' });
        return true;
      }
      const parseValue = (value, fallback) => {
        if (typeof value === 'string') { try { return JSON.parse(value); } catch { return fallback; } }
        return value ?? fallback;
      };
      const validation = validateVoiceAgentConfig({
        ...agent,
        systemPrompt: agent.system_prompt,
        voiceId: agent.voice_id,
        enabledFeatures: parseValue(agent.enabled_features, {}),
        handoffPolicy: parseValue(agent.handoff_policy, {}),
        allowedTools: parseValue(agent.allowed_tools, []),
        status: 'active'
      }, {
        models: gatewayModels(ctx),
        toolIds: (ctx.toolRegistry?.listTools?.() || []).map(tool => tool.id),
        channelAdapters: ctx.voiceChannelAdapters || {}
      });
      if (!validation.valid) {
        sendJson(res, 409, {
          error: 'Voice Agent cannot be activated until its provider and live channel are verified.',
          code: validation.errors.some(error => error.code === 'VOICE_MODEL_NOT_READY')
            ? 'VOICE_MODEL_NOT_READY'
            : 'VOICE_CHANNEL_NOT_CONNECTED',
          details: validation.errors
        });
        return true;
      }
      const activated = await runInTenantTx(pgPool, tenantCtx, tx => tx.query(
        `UPDATE ai_voice_agents SET status='active', version=version+1, updated_at=now()
         WHERE agency_id=$1 AND location_id=$2 AND id=$3
         RETURNING id, name, provider, model, channel, status, version, updated_at`,
        [tx.agencyId, tx.locationId, voiceId]
      ).then(response => response.rows[0] || null));
      if (!activated) {
        sendJson(res, 404, { error: 'Voice Agent not found.', code: 'VOICE_AGENT_NOT_FOUND' });
        return true;
      }
      auditLog?.('ai.v2.voice_agent_activated', actor, { voiceAgentId: voiceId, channel: activated.channel });
      sendJson(res, 200, { voiceAgent: activated });
      return true;
    }
  }

  const toolApprovalMatch = subPath.match(/^\/tool-calls\/([a-f0-9-]{36})\/(approve|reject)$/i);
  if (method === 'POST' && toolApprovalMatch) {
    if (!checkActorPermission(actor, 'ai:tools:approve', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI tool approval permission required.', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 503, { error: 'AI tool approvals require durable PostgreSQL storage.', code: 'AI_STUDIO_STORAGE_UNAVAILABLE' });
      return true;
    }
    const body = await readBody(req);
    try {
      const approved = await runInTenantTx(pgPool, tenantCtx, tx =>
        toolApprovalMatch[2].toLowerCase() === 'approve'
          ? ai2Repo.approveToolCall(tx, {
              id: toolApprovalMatch[1],
              approvedBy: tenantCtx.actorId,
              note: body?.note
            })
          : ai2Repo.rejectToolCall(tx, {
              id: toolApprovalMatch[1],
              rejectedBy: tenantCtx.actorId,
              note: body?.note
            })
      );
      if (!approved) {
        sendJson(res, 409, {
          error: 'This approval is no longer pending, is expired, or does not belong to the active workspace.',
          code: 'AI_TOOL_APPROVAL_UNAVAILABLE'
        });
        return true;
      }
      auditLog?.(
        toolApprovalMatch[2].toLowerCase() === 'approve' ? 'ai.v2.tool_approved' : 'ai.v2.tool_rejected',
        actor,
        { toolCallId: approved.id, toolName: approved.tool_name }
      );
      sendJson(res, 200, {
        approval: {
          id: approved.id,
          toolName: approved.tool_name,
          riskLevel: approved.risk_level,
          status: approved.approval_status,
          expiresAt: approved.approval_expires_at,
          note: String(body?.note || '').trim().slice(0, 500) || null
        },
        execution: 'not_started',
        message: toolApprovalMatch[2].toLowerCase() === 'approve'
          ? 'Approved for one execution only when the agent requests the exact same tool arguments. Run the agent again to use this approval.'
          : 'The proposed action was rejected. No tool was executed.'
      });
      return true;
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'AI tool approval failed.', code: error.code || 'AI_TOOL_APPROVAL_ERROR' });
      return true;
    }
  }

  const executeAgentMatch = subPath.match(/^\/agents\/([a-zA-Z0-9_-]{1,120})\/run$/);
  if (method === 'POST' && executeAgentMatch) {
    if (!checkActorPermission(actor, 'ai:read', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI execution permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 503, { error: 'Agent execution requires durable PostgreSQL storage.', code: 'AI_STUDIO_STORAGE_UNAVAILABLE' });
      return true;
    }
    if (!ctx.runtime || typeof ctx.runtime.runAgent !== 'function') {
      sendJson(res, 503, { error: 'The bounded AI runtime is not configured.', code: 'AI_RUNTIME_UNAVAILABLE' });
      return true;
    }

    const body = await readBody(req);
    const inputMessages = Array.isArray(body?.messages) ? body.messages : [];
    const messages = inputMessages
      .filter((message) => message && ['user', 'assistant'].includes(message.role) && typeof message.content === 'string')
      .slice(-40);
    const lastUserMessage = [...messages].reverse().find((message) => message.role === 'user');
    if (!lastUserMessage || lastUserMessage.content.trim().length === 0 || lastUserMessage.content.length > 16_000) {
      sendJson(res, 400, { error: 'Provide a non-empty user message (maximum 16,000 characters).', code: 'INVALID_AGENT_INPUT' });
      return true;
    }

    try {
      const agent = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.getAgent(tx, { id: executeAgentMatch[1] }));
      if (!agent) {
        sendJson(res, 404, { error: 'Agent not found in the active workspace.', code: 'AGENT_NOT_FOUND' });
        return true;
      }
      if (agent.status !== 'active') {
        sendJson(res, 409, { error: 'This agent is not active.', code: 'AGENT_NOT_ACTIVE' });
        return true;
      }
      const executableModel = listExecutableAgentModels(ctx).find(model =>
        model.modelId === agent.model && model.provider === agent.provider && model.available
      );
      if (!executableModel) {
        sendJson(res, 503, {
          error: 'The agent provider no longer has an executable text-completion adapter. Reconnect the provider or select an available model.',
          code: 'AI_MODEL_UNAVAILABLE'
        });
        return true;
      }

      const governance = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.getAgencyAiUsageSummary(tx));
      costGovernance?.setTenantMonthlyBudget?.({
        agencyId: agency.id,
        locationId: activeLocation.id,
        budgetMicrocents: governance.hardLimit ? governance.monthlyBudgetMicrocents : Number.MAX_SAFE_INTEGER
      });
      if (governance.hardLimit && governance.spentMicrocents >= governance.monthlyBudgetMicrocents) {
        sendJson(res, 402, {
          error: 'The agency monthly AI budget has been reached. Execution is blocked by the persisted agency policy.',
          code: 'AI_BUDGET_EXCEEDED',
          governance
        });
        return true;
      }

      const provider = String(agent.provider || 'local_embedded');
      const model = String(agent.model || 'operza-deterministic-v1');
      const run = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.createExecutionRun(tx, {
        agentId: agent.id,
        userId: tenantCtx.actorId,
        provider,
        model
      }));

      const parseJsonArray = (value) => {
        if (Array.isArray(value)) return value;
        if (typeof value === 'string') {
          try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
        }
        return [];
      };
      const agentConfig = {
        id: agent.id,
        name: agent.name,
        persona: agent.persona,
        systemPrompt: agent.system_prompt || '',
        provider,
        model,
        maxSteps: agent.max_steps,
        maxTokensPerRun: agent.max_tokens_per_run,
        allowedTools: parseJsonArray(agent.allowed_tools),
        guardrails: agent.guardrails || {}
      };

      const approvalIds = Array.isArray(body?.approvalIds)
        ? body.approvalIds.filter((id) => typeof id === 'string').slice(0, 20)
        : [];
      const approvalEvidence = approvalIds.length
        ? await runInTenantTx(pgPool, tenantCtx, tx =>
            ai2Repo.consumeToolCallApprovals(tx, { ids: approvalIds, agentId: agent.id })
          )
        : [];
      const approvalEvidenceByTool = {};
      for (const evidence of approvalEvidence) {
        if (!approvalEvidenceByTool[evidence.toolId]) approvalEvidenceByTool[evidence.toolId] = [];
        approvalEvidenceByTool[evidence.toolId].push(evidence);
      }

      let result;
      try {
        result = await ctx.runtime.runAgent({
          runId: run.id,
          agentConfig,
          messages,
          actor,
          tenantContext: { agencyId: agency.id, locationId: activeLocation.id },
          approvalEvidenceByTool
        });
      } catch (error) {
        result = {
          ok: false,
          runId: run.id,
          status: 'failed',
          code: error?.code || 'AGENT_EXECUTION_FAILED',
          message: String(error?.message || 'Agent execution failed').slice(0, 500),
          stepsCount: 0,
          toolCalls: []
        };
      }

      const stored = await runInTenantTx(pgPool, tenantCtx, async tx => {
        for (let index = 0; index < (result.toolCalls || []).length; index += 1) {
          const call = result.toolCalls[index];
          await ai2Repo.recordToolCall(tx, {
            runId: run.id,
            toolName: call.toolId,
            riskLevel: call.riskClass || 'read_only',
            idempotencyKey: call.idempotencyKey || (run.id + ':' + index + ':' + call.toolId),
            status: call.status,
            code: call.code,
            inputDigest: call.inputDigest,
            durationMs: call.durationMs
          });
        }
        const updatedRun = await ai2Repo.finishExecutionRun(tx, {
          runId: run.id,
          status: result.status,
          stepsCount: result.stepsCount,
          inputTokens: result.usage?.inputTokens,
          outputTokens: result.usage?.outputTokens,
          estimatedCostMicrocents: result.usage?.estimatedCostMicrocents,
          durationMs: result.durationMs,
          errorCode: result.code,
          citations: result.citations || []
        });
        if (result.usage) {
          await ai2Repo.recordUsageEvent(tx, {
            userId: tenantCtx.actorId,
            agentId: agent.id,
            runId: run.id,
            provider,
            model,
            requestType: 'chat',
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
            estimatedCostMicrocents: result.usage.estimatedCostMicrocents,
            actualProviderCostMicrocents: result.usage.actualProviderCostMicrocents
          });
        }
        return updatedRun;
      });

      auditLog?.('ai.v2.agent_run_finished', actor, { agentId: agent.id, runId: run.id, status: result.status });
      sendJson(res, result.ok ? 200 : (result.status === 'budget_exceeded' ? 402 : 502), {
        run: stored,
        result
      });
      return true;
    } catch (error) {
      sendJson(res, 500, { error: error.message || 'Agent execution could not be persisted.', code: error.code || 'AGENT_EXECUTION_ERROR' });
      return true;
    }
  }

  if (method === 'POST' && subPath === '/agents/import') {
    if (!checkActorPermission(actor, 'ai:agents:manage')) {
      sendJson(res, 403, { error: 'AI agent management permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 503, { error: 'AI agent import requires durable PostgreSQL storage.', code: 'AI_STUDIO_STORAGE_UNAVAILABLE' });
      return true;
    }
    const body = await readBody(req);
    const modelRegistry = listExecutableAgentModels(ctx);
    const toolIds = (ctx.toolRegistry?.listTools?.() || []).map((tool) => tool.id);
    const validation = validateAgentImport(body?.bundle || body, {
      models: modelRegistry,
      toolIds
    });
    if (!validation.valid) {
      sendJson(res, 400, {
        error: 'Agent bundle validation failed.',
        code: 'INVALID_AGENT_IMPORT',
        details: validation.errors
      });
      return true;
    }
    try {
      const agent = await runInTenantTx(pgPool, tenantCtx, tx =>
        ai2Repo.createAgent(tx, {
          ...validation.value,
          createdBy: tenantCtx.actorId
        })
      );
      auditLog?.('ai.v2.agent_imported', actor, { id: agent.id, version: agent.version || 1 });
      sendJson(res, 201, {
        agent,
        importedAs: 'draft',
        persistence: { mode: 'postgres', available: true }
      });
      return true;
    } catch (error) {
      sendJson(res, 500, {
        error: 'Agent bundle could not be imported.',
        code: error.code || 'AI_AGENT_IMPORT_FAILED'
      });
      return true;
    }
  }

  const agentResourceMatch = subPath.match(/^\\/agents\\/([a-zA-Z0-9_-]{1,120})(?:\\/(export|versions))?$/);
  if (agentResourceMatch && method === 'GET' && ['export', 'versions'].includes(agentResourceMatch[2])) {
    if (!checkActorPermission(actor, 'ai:read', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI agent inspection permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 503, { error: 'Agent inspection requires durable PostgreSQL storage.', code: 'AI_STUDIO_STORAGE_UNAVAILABLE' });
      return true;
    }
    try {
      const agentId = agentResourceMatch[1];
      if (agentResourceMatch[2] === 'export') {
        const agent = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.getAgent(tx, { id: agentId }));
        if (!agent) {
          sendJson(res, 404, { error: 'Agent not found in the active workspace.', code: 'AGENT_NOT_FOUND' });
          return true;
        }
        sendJson(res, 200, { bundle: exportAgentBundle(agent) });
        return true;
      }
      const versions = await runInTenantTx(pgPool, tenantCtx, tx =>
        ai2Repo.listAgentVersions(tx, { agentId })
      );
      sendJson(res, 200, { versions });
      return true;
    } catch (error) {
      sendJson(res, 500, { error: 'Agent configuration history could not be loaded.', code: error.code || 'AI_AGENT_HISTORY_ERROR' });
      return true;
    }
  }

  const updateAgentMatch = subPath.match(/^\\/agents\\/([a-zA-Z0-9_-]{1,120})$/);
  if (method === 'PATCH' && updateAgentMatch) {
    if (!checkActorPermission(actor, 'ai:agents:manage')) {
      sendJson(res, 403, { error: 'AI agent management permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 503, { error: 'Agent updates require durable PostgreSQL storage.', code: 'AI_STUDIO_STORAGE_UNAVAILABLE' });
      return true;
    }
    const body = await readBody(req);
    try {
      const agent = await runInTenantTx(pgPool, tenantCtx, tx =>
        ai2Repo.getAgent(tx, { id: updateAgentMatch[1] })
      );
      if (!agent) {
        sendJson(res, 404, { error: 'Agent not found in the active workspace.', code: 'AGENT_NOT_FOUND' });
        return true;
      }
      const modelRegistry = (ctx.modelRouter || modelRouter).listModels();
      const selectedModel = modelRegistry.find(item => item.modelId === (body?.model || agent.model));
      if (!selectedModel || selectedModel.readiness === MODEL_READINESS.UNAVAILABLE) {
        sendJson(res, 400, { error: 'The selected AI model is unavailable or not configured for execution.', code: 'AI_MODEL_UNAVAILABLE' });
        return true;
      }
      if ((body?.provider || agent.provider) !== selectedModel.provider) {
        sendJson(res, 400, { error: 'The selected provider does not match the model registry.', code: 'AI_MODEL_PROVIDER_MISMATCH' });
        return true;
      }
      const parseJson = (value, fallback) => {
        if (Array.isArray(value) || (value && typeof value === 'object')) return value;
        if (typeof value === 'string') {
          try { return JSON.parse(value); } catch { return fallback; }
        }
        return fallback;
      };
      const requestedTools = body?.allowedTools ?? parseJson(agent.allowed_tools, []);
      const knownTools = new Set((ctx.toolRegistry?.listTools?.() || []).map(tool => tool.id));
      if (!Array.isArray(requestedTools) || requestedTools.some(toolId => !knownTools.has(toolId))) {
        sendJson(res, 400, { error: 'Agent includes a tool that is not registered on this server.', code: 'AI_AGENT_TOOL_UNAVAILABLE' });
        return true;
      }
      const updated = await runInTenantTx(pgPool, tenantCtx, tx =>
        ai2Repo.updateAgent(tx, {
          id: agent.id,
          expectedVersion: Number(body?.expectedVersion),
          name: body?.name ?? agent.name,
          persona: body?.persona ?? agent.persona,
          systemPrompt: body?.systemPrompt ?? agent.system_prompt,
          provider: selectedModel.provider,
          model: selectedModel.modelId,
          maxSteps: body?.maxSteps ?? agent.max_steps,
          maxTokensPerRun: body?.maxTokensPerRun ?? agent.max_tokens_per_run,
          allowedTools: requestedTools,
          // Knowledge sources are tenant-owned references. This endpoint preserves
          // the active agent's current references and never trusts browser-supplied IDs.
          knowledgeBaseIds: parseJson(agent.knowledge_base_ids, []),
          guardrails: body?.guardrails ?? parseJson(agent.guardrails, {}),
          status: body?.status ?? agent.status,
          updatedBy: tenantCtx.actorId
        })
      );
      if (!updated) {
        sendJson(res, 409, { error: 'Agent version changed. Refresh before saving this configuration.', code: 'AGENT_VERSION_CONFLICT' });
        return true;
      }
      auditLog?.('ai.v2.agent_version_created', actor, { id: agent.id, version: updated.version });
      sendJson(res, 200, { agent: updated });
      return true;
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Agent update failed.', code: error.code || 'AI_AGENT_UPDATE_ERROR' });
      return true;
    }
  }

  if (subPath === '/agents') {
    if (method === 'POST' && !checkActorPermission(actor, 'ai:agents:manage')) {
      sendJson(res, 403, { error: 'AI agent management permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (method === 'GET' && !checkActorPermission(actor, 'ai:read', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI read permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      if (method === 'GET') {
        sendJson(res, 200, { agents: [], persistence: { mode: 'json', available: false, required: 'postgres' } });
      } else if (method === 'POST') {
        sendJson(res, 503, {
          error: 'AI agent configurations require durable PostgreSQL storage. This workspace is currently using JSON mode.',
          code: 'AI_STUDIO_STORAGE_UNAVAILABLE'
        });
      }
      return true;
    }
    if (method === 'GET') {
      const agents = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.listAgents(tx));
      sendJson(res, 200, { agents, persistence: { mode: 'postgres', available: true } });
      return true;
    }
    if (method === 'POST') {
      const body = await readBody(req);
      const selectedModel = listExecutableAgentModels(ctx).find(item => item.modelId === body?.model);
      if (!selectedModel || selectedModel.readiness === MODEL_READINESS.UNAVAILABLE) {
        sendJson(res, 400, { error: 'The selected AI model is unavailable or not configured for execution.', code: 'AI_MODEL_UNAVAILABLE' });
        return true;
      }
      if (body?.provider && body.provider !== selectedModel.provider) {
        sendJson(res, 400, { error: 'The selected provider does not match the model registry.', code: 'AI_MODEL_PROVIDER_MISMATCH' });
        return true;
      }
      const requestedTools = Array.isArray(body?.allowedTools) ? body.allowedTools : [];
      const knownTools = new Set((ctx.toolRegistry?.listTools?.() || []).map(tool => tool.id));
      if (requestedTools.some(toolId => !knownTools.has(toolId))) {
        sendJson(res, 400, { error: 'Agent includes a tool that is not registered on this server.', code: 'AI_AGENT_TOOL_UNAVAILABLE' });
        return true;
      }
      const agent = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.createAgent(tx, {
        ...(body || {}),
        provider: selectedModel.provider,
        model: selectedModel.modelId,
        createdBy: tenantCtx.actorId
      }));
      auditLog?.('ai.v2.agent_created', actor, { id: agent.id });
      sendJson(res, 201, { agent, persistence: { mode: 'postgres', available: true } });
      return true;
    }
  }

  const runDetailMatch = subPath.match(/^\\/runs\\/([a-zA-Z0-9_-]{1,120})$/);
  if (method === 'GET' && runDetailMatch) {
    if (!checkActorPermission(actor, 'ai:read', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI run inspection permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      sendJson(res, 503, { error: 'AI run inspection requires durable PostgreSQL storage.', code: 'AI_STUDIO_STORAGE_UNAVAILABLE' });
      return true;
    }
    try {
      const detail = await runInTenantTx(pgPool, tenantCtx, tx =>
        ai2Repo.getRunDetail(tx, { id: runDetailMatch[1] })
      );
      if (!detail) {
        sendJson(res, 404, { error: 'AI run not found in the active workspace.', code: 'AI_RUN_NOT_FOUND' });
        return true;
      }
      sendJson(res, 200, detail);
      return true;
    } catch (error) {
      sendJson(res, 500, { error: 'AI run details could not be loaded.', code: error.code || 'AI_RUN_INSPECTION_ERROR' });
      return true;
    }
  }

  if (subPath === '/runs') {
    if (method === 'POST' && !checkActorPermission(actor, 'ai:agents:manage')) {
      sendJson(res, 403, { error: 'AI agent management permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (method === 'GET' && !checkActorPermission(actor, 'ai:read', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI read permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      if (method === 'GET') {
        sendJson(res, 200, { runs: [], persistence: { mode: 'json', available: false, required: 'postgres' } });
      } else if (method === 'POST') {
        sendJson(res, 503, {
          error: 'AI run plans require durable PostgreSQL storage. This workspace is currently using JSON mode.',
          code: 'AI_STUDIO_STORAGE_UNAVAILABLE'
        });
      }
      return true;
    }
    if (method === 'GET') {
      const runs = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.listRuns(tx));
      sendJson(res, 200, { runs, persistence: { mode: 'postgres', available: true } });
      return true;
    }
    if (method === 'POST') {
      const body = await readBody(req);
      const planCheck = validateAgentPlan(
        { objective: body?.objective || 'Run agent task', steps: body?.steps || [{ action: 'respond' }] },
        { allowedTools: body?.allowedTools || [] }
      );
      if (!planCheck.valid) {
        sendJson(res, 400, { error: 'Invalid agent plan', code: 'INVALID_AGENT_PLAN', errors: planCheck.errors });
        return true;
      }
      const created = await runInTenantTx(pgPool, tenantCtx, tx =>
        ai2Repo.createRunWithPlan(tx, {
          agentId: body?.agentId || null,
          userId: tenantCtx.actorId,
          objective: body?.objective || 'Run agent task',
          steps: body?.steps || [{ action: 'respond' }],
          validated: true
        })
      );
      sendJson(res, 201, created);
      return true;
    }
  }

  if (subPath === '/memories') {
    if (method === 'POST' && !checkActorPermission(actor, 'ai:agents:manage', ['ai:governance:manage'])) {
      sendJson(res, 403, { error: 'AI memory management permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (method === 'GET' && !checkActorPermission(actor, 'ai:memory:read', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI memory read permission required', code: 'FORBIDDEN' });
      return true;
    }
    if (!pgPool) {
      if (method === 'GET') {
        sendJson(res, 200, { memories: [], persistence: { mode: 'json', available: false, required: 'postgres' } });
      } else if (method === 'POST') {
        sendJson(res, 503, {
          error: 'AI memories require durable PostgreSQL storage. This workspace is currently using JSON mode.',
          code: 'AI_STUDIO_STORAGE_UNAVAILABLE'
        });
      }
      return true;
    }
    if (method === 'GET') {
      const memories = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.listMemories(tx, { userId: tenantCtx.actorId }));
      sendJson(res, 200, { memories, persistence: { mode: 'postgres', available: true } });
      return true;
    }
    if (method === 'POST') {
      const body = await readBody(req);
      try {
        const memory = await runInTenantTx(pgPool, tenantCtx, tx =>
          ai2Repo.createMemory(tx, { ...body, userId: tenantCtx.actorId })
        );
        sendJson(res, 201, { memory, persistence: { mode: 'postgres', available: true } });
      } catch (err) {
        sendJson(res, 400, { error: err.message, code: err.code || 'MEMORY_ERROR' });
      }
      return true;
    }
  }

  if (method === 'POST' && subPath === '/evals/run') {
    if (!checkActorPermission(actor, 'ai:governance:manage', ['ai:agents:manage'])) {
      sendJson(res, 403, { error: 'AI governance permission required', code: 'FORBIDDEN' });
      return true;
    }
    const evalResult = runAiEvaluationSuiteV2();
    if (pgPool) {
      const saved = await runInTenantTx(pgPool, tenantCtx, tx => ai2Repo.recordEvalRun(tx, evalResult));
      sendJson(res, 200, { evalResult, record: saved });
      return true;
    }
    sendJson(res, 200, { evalResult });
    return true;
  }

  return false;
}
