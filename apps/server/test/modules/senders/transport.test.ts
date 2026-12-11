import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSecretBox } from '../../../src/lib/crypto.js';
import { createTransportCache, type SenderSmtp } from '../../../src/modules/senders/transport.js';

const box = createSecretBox(randomBytes(32).toString('base64'));
const sender = (id: string): SenderSmtp => ({
  id,
  smtpHost: 'smtp.ethereal.email',
  smtpPort: 587,
  smtpUser: `${id}@ethereal.email`,
  smtpPassEnc: box.encrypt('pw'),
});

describe('transport cache', () => {
  it('returns the same transport for the same sender and a new one per sender', () => {
    const cache = createTransportCache({ dryRun: true, maxConnections: 2, decrypt: box.decrypt });
    const a = cache.get(sender('a'));
    expect(cache.get(sender('a'))).toBe(a);
    expect(cache.get(sender('b'))).not.toBe(a);
    expect(cache.size).toBe(2);
    cache.closeAll();
    expect(cache.size).toBe(0);
  });

  it('builds a pooled SMTP transport with the decrypted password', () => {
    const cache = createTransportCache({ dryRun: false, maxConnections: 2, decrypt: box.decrypt });
    const transport = cache.get(sender('c'));
    const options = transport.options as {
      pool?: boolean;
      maxConnections?: number;
      host?: string;
      auth?: { user: string; pass: string };
    };
    expect(options).toMatchObject({
      pool: true,
      maxConnections: 2,
      host: 'smtp.ethereal.email',
      auth: { user: 'c@ethereal.email', pass: 'pw' },
    });
    cache.closeAll();
  });

  it('uses jsonTransport in dry-run mode (no network)', async () => {
    const cache = createTransportCache({ dryRun: true, maxConnections: 2, decrypt: box.decrypt });
    const info = await cache.get(sender('d')).sendMail({
      from: 'd@ethereal.email',
      to: 'someone@example.com',
      subject: 'hi',
      html: '<p>hi</p>',
      messageId: '<email-1@scheduler.local>',
    });
    expect(JSON.parse(info.message as string)).toMatchObject({
      subject: 'hi',
      messageId: '<email-1@scheduler.local>',
    });
    cache.closeAll();
  });
});
