import type { Sender } from '@prisma/client';
import nodemailer, { type Transporter } from 'nodemailer';

export type SenderSmtp = Pick<Sender, 'id' | 'smtpHost' | 'smtpPort' | 'smtpUser' | 'smtpPassEnc'>;

export interface TransportCacheOptions {
  /** SMTP_DRY_RUN: build jsonTransport instances that never touch the network. */
  dryRun: boolean;
  maxConnections: number;
  decrypt: (payload: string) => string;
}

export interface TransportCache {
  /** One pooled transport per sender id, created on first use and reused after. */
  get(sender: SenderSmtp): Transporter;
  readonly size: number;
  closeAll(): void;
}

export function createTransportCache(opts: TransportCacheOptions): TransportCache {
  const cache = new Map<string, Transporter>();

  const build = (sender: SenderSmtp): Transporter => {
    if (opts.dryRun) return nodemailer.createTransport({ jsonTransport: true });
    return nodemailer.createTransport({
      pool: true,
      maxConnections: opts.maxConnections,
      host: sender.smtpHost,
      port: sender.smtpPort,
      secure: sender.smtpPort === 465,
      auth: { user: sender.smtpUser, pass: opts.decrypt(sender.smtpPassEnc) },
    });
  };

  return {
    get(sender) {
      let transport = cache.get(sender.id);
      if (!transport) {
        transport = build(sender);
        cache.set(sender.id, transport);
      }
      return transport;
    },
    get size() {
      return cache.size;
    },
    closeAll() {
      for (const transport of cache.values()) transport.close();
      cache.clear();
    },
  };
}
