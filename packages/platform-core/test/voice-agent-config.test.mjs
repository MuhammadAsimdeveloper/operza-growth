import test from 'node:test';
import assert from 'node:assert/strict';
import { validateVoiceAgentConfig } from '../src/ai/voice-agent-config.mjs';

const models = [
  {
    provider: 'openai',
    id: 'gpt-4o-mini',
    available: true,
    providerStatus: 'production_connected',
    capabilities: { textGeneration: true, audioInput: true, audioOutput: true }
  },
  {
    provider: 'gemini',
    id: 'gemini-1.5-flash',
    available: true,
    providerStatus: 'credential_verified',
    capabilities: { textGeneration: true, audioInput: true, audioOutput: false }
  }
];

const base = {
  name: 'Web support assistant',
  description: 'Answers common website questions.',
  systemPrompt: 'Be concise and transfer complex cases to a human.',
  provider: 'openai',
  model: 'gpt-4o-mini',
  voiceId: 'alloy',
  language: 'en',
  channel: 'web',
  status: 'draft',
  allowedTools: ['crm.search_contacts'],
  enabledFeatures: { transcription: true, recording: false, summaries: true },
  handoffPolicy: { enabled: true, target: 'human_queue' }
};

test('Voice Agent configuration validates and preserves a safe draft without a live transport', () => {
  const result = validateVoiceAgentConfig(base, {
    models,
    toolIds: ['crm.search_contacts'],
    channelAdapters: {}
  });
  assert.equal(result.valid, true);
  assert.equal(result.value.status, 'draft');
  assert.equal(result.value.channel, 'web');
  assert.equal(result.value.enabledFeatures.recording, false);
});

test('Voice Agent activation requires verified audio input/output and a real channel adapter', () => {
  const noAdapter = validateVoiceAgentConfig({ ...base, status: 'active' }, {
    models,
    toolIds: ['crm.search_contacts'],
    channelAdapters: {}
  });
  assert.equal(noAdapter.valid, false);
  assert.ok(noAdapter.errors.some((error) => error.code === 'VOICE_CHANNEL_NOT_CONNECTED'));

  const audioInputOnly = validateVoiceAgentConfig({
    ...base, provider: 'gemini', model: 'gemini-1.5-flash', status: 'active'
  }, {
    models,
    toolIds: ['crm.search_contacts'],
    channelAdapters: { web: { available: true, startSession() {} } }
  });
  assert.ok(audioInputOnly.errors.some((error) => error.code === 'VOICE_MODEL_NOT_READY'));
});

test('Voice Agent activation accepts only an executable audio-capable model and registered transport', () => {
  const result = validateVoiceAgentConfig({ ...base, status: 'active' }, {
    models,
    toolIds: ['crm.search_contacts'],
    channelAdapters: { web: { available: true, startSession() {} } }
  });
  assert.equal(result.valid, true);
  assert.equal(result.value.status, 'active');
});

test('Voice Agent rejects unknown tools, unsupported channels and invalid language tags', () => {
  const result = validateVoiceAgentConfig({
    ...base,
    channel: 'telegram',
    language: 'English-ish',
    allowedTools: ['admin.delete_all']
  }, { models, toolIds: ['crm.search_contacts'] });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.code === 'INVALID_VOICE_CHANNEL'));
  assert.ok(result.errors.some((error) => error.code === 'INVALID_VOICE_LANGUAGE'));
  assert.ok(result.errors.some((error) => error.code === 'VOICE_TOOL_UNAVAILABLE'));
});
