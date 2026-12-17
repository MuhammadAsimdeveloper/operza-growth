const CHANNELS = new Set(['web', 'phone', 'sip', 'whatsapp']);
const PROVIDER_READINESS = new Set([
  'configured', 'credential_verified', 'sandbox_verified', 'production_connected'
]);

export function validateVoiceAgentConfig(input = {}, {
  models = [],
  toolIds = [],
  channelAdapters = {}
} = {}) {
  const errors = [];
  const name = String(input.name || '').trim();
  const description = String(input.description || '').trim();
  const systemPrompt = String(input.systemPrompt || '').trim();
  const provider = String(input.provider || '').trim();
  const model = String(input.model || '').trim();
  const voiceId = String(input.voiceId || 'alloy').trim();
  const language = String(input.language || 'en').trim();
  const channel = String(input.channel || 'web').trim();
  const allowedTools = Array.isArray(input.allowedTools)
    ? [...new Set(input.allowedTools.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean))]
    : [];
  const requestedStatus = String(input.status || 'draft');

  if (!name || name.length > 80) errors.push({ code: 'INVALID_VOICE_AGENT_NAME', message: 'Voice agent name must contain 1–80 characters.' });
  if (description.length > 500) errors.push({ code: 'INVALID_VOICE_AGENT_DESCRIPTION', message: 'Description must be 500 characters or fewer.' });
  if (!systemPrompt || systemPrompt.length > 20_000) errors.push({ code: 'INVALID_VOICE_AGENT_PROMPT', message: 'Voice instructions must contain 1–20,000 characters.' });
  if (!provider || provider.length > 80 || !model || model.length > 180) errors.push({ code: 'INVALID_VOICE_MODEL', message: 'Select a provider and model.' });
  if (!voiceId || voiceId.length > 80 || !/^[a-zA-Z0-9._-]+$/.test(voiceId)) errors.push({ code: 'INVALID_VOICE_ID', message: 'Voice ID contains unsupported characters.' });
  try { new Intl.Locale(language); } catch { errors.push({ code: 'INVALID_VOICE_LANGUAGE', message: 'Language must be a valid BCP-47 tag.' }); }
  if (!CHANNELS.has(channel)) errors.push({ code: 'INVALID_VOICE_CHANNEL', message: 'Choose a supported voice channel.' });
  if (!['draft', 'active', 'disabled'].includes(requestedStatus)) errors.push({ code: 'INVALID_VOICE_STATUS', message: 'Voice agent status is invalid.' });
  if (allowedTools.length > 30 || allowedTools.some((toolId) => !toolIds.includes(toolId))) {
    errors.push({ code: 'VOICE_TOOL_UNAVAILABLE', message: 'Voice agent contains a tool that is not registered on this server.' });
  }

  const selected = models.find((entry) => entry?.id === model && entry?.provider === provider);
  if (!selected) errors.push({ code: 'VOICE_MODEL_UNKNOWN', message: 'Selected model is not present in the provider catalogue.' });
  if (requestedStatus === 'active') {
    if (!selected?.available || !selected?.capabilities?.audioInput || !selected?.capabilities?.audioOutput ||
        !PROVIDER_READINESS.has(String(selected.providerStatus || '').toLowerCase())) {
      errors.push({ code: 'VOICE_MODEL_NOT_READY', message: 'Activation requires a verified model with audio input and output.' });
    }
    const channelAdapter = channelAdapters[channel];
    if (!channelAdapter || channelAdapter.available !== true || typeof channelAdapter.startSession !== 'function') {
      errors.push({ code: 'VOICE_CHANNEL_NOT_CONNECTED', message: 'No verified live transport is connected for this voice channel.' });
    }
  }

  const enabledFeatures = input.enabledFeatures && typeof input.enabledFeatures === 'object'
    ? input.enabledFeatures
    : {};
  const handoffPolicy = input.handoffPolicy && typeof input.handoffPolicy === 'object'
    ? input.handoffPolicy
    : {};

  return {
    valid: errors.length === 0,
    errors,
    value: errors.length === 0 ? {
      name,
      description,
      systemPrompt,
      provider,
      model,
      voiceId,
      language,
      channel,
      status: requestedStatus,
      enabledFeatures: {
        transcription: enabledFeatures.transcription !== false,
        recording: enabledFeatures.recording === true,
        summaries: enabledFeatures.summaries !== false
      },
      handoffPolicy: {
        enabled: handoffPolicy.enabled !== false,
        target: String(handoffPolicy.target || 'human_queue').trim().slice(0, 120)
      },
      allowedTools
    } : null
  };
}
