import {
  computeHmacHex,
  decryptSecret,
  encryptSecret,
  hashPassword,
  hashToken,
  verifyHmacHex,
  verifyPassword,
} from './crypto.util';

describe('crypto.util', () => {
  const encryptionKey = 'test-encryption-key-with-sufficient-length';

  it('encrypts and decrypts secrets using AES-256-GCM', () => {
    const plaintext = 'whsec_test_1234567890';
    const encrypted = encryptSecret(plaintext, encryptionKey);

    expect(encrypted).not.toContain(plaintext);
    expect(encrypted.split(':')).toHaveLength(3);
    expect(decryptSecret(encrypted, encryptionKey)).toBe(plaintext);
  });

  it('rejects tampered ciphertext', () => {
    const encrypted = encryptSecret('secret-value', encryptionKey);
    const parts = encrypted.split(':');
    parts[2] = parts[2].replace(/^./, parts[2][0] === 'a' ? 'b' : 'a');

    expect(() => decryptSecret(parts.join(':'), encryptionKey)).toThrow();
  });

  it('hashes tokens deterministically with SHA-256', () => {
    const hashA = hashToken('vl_live_abc123');
    const hashB = hashToken('vl_live_abc123');

    expect(hashA).toHaveLength(64);
    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(hashToken('vl_live_other'));
  });

  it('verifies HMAC signatures in timing-safe manner', () => {
    const payload = '{"event":"charge.success"}';
    const secret = 'sk_test_secret';
    const signature = computeHmacHex('sha512', secret, payload);

    expect(verifyHmacHex('sha512', secret, payload, signature)).toBe(true);
    expect(verifyHmacHex('sha512', secret, payload, 'deadbeef')).toBe(false);
    expect(verifyHmacHex('sha512', 'wrong_secret', payload, signature)).toBe(false);
  });

  it('hashes and verifies passwords with scrypt', async () => {
    const hash = await hashPassword('StrongPass123!');

    expect(hash.startsWith('scrypt:')).toBe(true);
    expect(await verifyPassword('StrongPass123!', hash)).toBe(true);
    expect(await verifyPassword('WrongPass123!', hash)).toBe(false);
  });
});
