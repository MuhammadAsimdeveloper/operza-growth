import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptSecret, decryptSecret } from '../../../packages/platform-core/src/secret-vault.mjs';

test('Secret Vault: AES-256-GCM encrypts, decrypts, and rejects tampered ciphertext', () => {
  const masterKey = 'a-very-secure-32-byte-master-key-here!';
  const secret = 'sk_live_stripe_secret_key_123456789';

  const envelope = encryptSecret(secret, masterKey);
  assert.match(envelope, /^v1:[a-f0-9]{32}:[a-f0-9]{32}:[a-f0-9]{32}:[a-f0-9]+$/);
  assert.equal(decryptSecret(envelope, masterKey), secret);

  const tampered = envelope.slice(0, -4) + 'abcd';
  assert.throws(() => decryptSecret(tampered, masterKey));
});
