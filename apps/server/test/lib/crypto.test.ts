import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSecretBox } from '../../src/lib/crypto.js';

const key = randomBytes(32).toString('base64');
const box = createSecretBox(key);

const flipFirstByte = (b64: string) => {
  const buf = Buffer.from(b64, 'base64');
  buf[0] = (buf[0] ?? 0) ^ 0xff;
  return buf.toString('base64');
};

describe('secret box (AES-256-GCM)', () => {
  it('round-trips text, including unicode and the empty string', () => {
    for (const plain of [
      'smtp-password',
      'https://hooks.slack.com/services/T/B/x',
      'pässwörd ✉',
      '',
    ]) {
      expect(box.decrypt(box.encrypt(plain))).toBe(plain);
    }
  });

  it('stores iv:tag:ciphertext with a 12-byte iv and 16-byte tag', () => {
    const parts = box.encrypt('hello').split(':');
    expect(parts).toHaveLength(3);
    expect(Buffer.from(parts[0]!, 'base64')).toHaveLength(12);
    expect(Buffer.from(parts[1]!, 'base64')).toHaveLength(16);
  });

  it('uses a fresh IV, so the same plaintext encrypts differently each time', () => {
    expect(box.encrypt('same')).not.toBe(box.encrypt('same'));
  });

  it('throws on tampered ciphertext', () => {
    const [iv, tag, ct] = box.encrypt('secret value').split(':') as [string, string, string];
    expect(() => box.decrypt([iv, tag, flipFirstByte(ct)].join(':'))).toThrow();
  });

  it('throws on a tampered auth tag or iv', () => {
    const [iv, tag, ct] = box.encrypt('secret value').split(':') as [string, string, string];
    expect(() => box.decrypt([iv, flipFirstByte(tag), ct].join(':'))).toThrow();
    expect(() => box.decrypt([flipFirstByte(iv), tag, ct].join(':'))).toThrow();
  });

  it('throws when decrypting with the wrong key', () => {
    const other = createSecretBox(randomBytes(32).toString('base64'));
    expect(() => other.decrypt(box.encrypt('secret value'))).toThrow();
  });

  it('throws on malformed payloads', () => {
    expect(() => box.decrypt('not-encrypted')).toThrow('malformed');
    expect(() => box.decrypt('a:b')).toThrow('malformed');
    expect(() => box.decrypt('YQ==:YQ==:YQ==')).toThrow('malformed');
  });

  it('rejects keys that are not 32 bytes', () => {
    expect(() => createSecretBox(randomBytes(16).toString('base64'))).toThrow('32 bytes');
  });
});
