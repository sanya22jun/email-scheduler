import type { estypes } from '@elastic/elasticsearch';
import type { EmailStatus } from '@prisma/client';
import { htmlToText } from '../campaigns/sanitize.js';

/** bodyText keeps the first 5 KB of the campaign body's text (plan §8). */
export const BODY_TEXT_MAX_CHARS = 5 * 1024;

/**
 * Index settings. `email_parts` splits addresses on punctuation, so "john.doe+x@acme.co.uk"
 * is findable by "john", "doe" or "acme". `toAddress.raw` (lower-cased keyword) still lets an
 * exact address win.
 */
export const INDEX_SETTINGS: estypes.IndicesIndexSettings = {
  number_of_shards: 1,
  number_of_replicas: 0, // single-node dev cluster; raise in production
  analysis: {
    tokenizer: {
      email_parts_tokenizer: { type: 'pattern', pattern: '[^\\p{L}\\p{N}]+' },
    },
    analyzer: {
      email_parts: { type: 'custom', tokenizer: 'email_parts_tokenizer', filter: ['lowercase'] },
    },
    normalizer: {
      lowercase: { type: 'custom', filter: ['lowercase'] },
    },
  },
};

/**
 * Mapping from plan §8, plus `id` (sortable tiebreaker), `completedAt` (Sent-tab order) and
 * `deferCount` (the Throttled filter). New fields are added to existing indices on boot
 * (ensureIndex); documents written before that gain them on the next index or `pnpm reindex`.
 */
export const INDEX_MAPPINGS: estypes.MappingTypeMapping = {
  dynamic: 'strict',
  properties: {
    id: { type: 'keyword' },
    userId: { type: 'keyword' },
    campaignId: { type: 'keyword' },
    senderEmail: { type: 'keyword', normalizer: 'lowercase' },
    status: { type: 'keyword' },
    deferCount: { type: 'integer' },
    toAddress: {
      type: 'text',
      analyzer: 'email_parts',
      fields: { raw: { type: 'keyword', normalizer: 'lowercase' } },
    },
    subject: { type: 'text' },
    bodyText: { type: 'text' },
    scheduledAt: { type: 'date' },
    sentAt: { type: 'date' },
    /** sentAt, or failedAt for failures: the Sent tab's order. */
    completedAt: { type: 'date' },
    createdAt: { type: 'date' },
  },
};

export interface EmailDoc {
  id: string;
  userId: string;
  campaignId: string;
  senderEmail: string;
  status: EmailStatus;
  deferCount: number;
  toAddress: string;
  subject: string;
  bodyText: string;
  scheduledAt: string;
  sentAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface EmailForDoc {
  id: string;
  userId: string;
  campaignId: string;
  status: EmailStatus;
  deferCount: number;
  toAddress: string;
  scheduledAt: Date;
  sentAt: Date | null;
  failedAt: Date | null;
  createdAt: Date;
}

/** Plain text for the body field (computed once per campaign by the indexer). */
export const bodyTextOf = (bodyHtml: string) => htmlToText(bodyHtml).slice(0, BODY_TEXT_MAX_CHARS);

export function toEmailDoc(
  email: EmailForDoc,
  campaign: { subject: string; bodyText: string },
  senderEmail: string,
): EmailDoc {
  const completed = email.sentAt ?? email.failedAt;
  return {
    id: email.id,
    userId: email.userId,
    campaignId: email.campaignId,
    senderEmail,
    status: email.status,
    deferCount: email.deferCount,
    toAddress: email.toAddress,
    subject: campaign.subject,
    bodyText: campaign.bodyText,
    scheduledAt: email.scheduledAt.toISOString(),
    sentAt: email.sentAt?.toISOString() ?? null,
    completedAt: completed?.toISOString() ?? null,
    createdAt: email.createdAt.toISOString(),
  };
}
