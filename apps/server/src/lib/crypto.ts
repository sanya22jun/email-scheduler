import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for secrets at rest (SMTP passwords, Slack webhook URLs and tokens).
 * Stored format: `iv:tag:ciphertext`, each part base64. A fresh 12-byte IV per message.
 */
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface SecretBox {
  encrypt(plaintext: string): string;
  /** Throws if the payload is malformed, was tampered with, or was sealed with another key. */
  decrypt(payload: string): string;
}

export function createSecretBox(base64Key: string): SecretBox {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) throw new Error('encryption key must be 32 bytes (base64-encoded)');

  return {
    encrypt(plaintext) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [iv, tag, ciphertext].map((b) => b.toString('base64')).join(':');
    },

    decrypt(payload) {
      const parts = payload.split(':');
      if (parts.length !== 3) throw new Error('malformed encrypted payload');
      const [iv, tag, ciphertext] = parts.map((p) => Buffer.from(p, 'base64')) as [
        Buffer,
        Buffer,
        Buffer,
      ];
      if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
        throw new Error('malformed encrypted payload');
      }
      const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    },
  };
}
