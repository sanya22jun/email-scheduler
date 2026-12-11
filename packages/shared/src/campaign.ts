import { z } from 'zod';
import { EMAIL_MAX_LENGTH } from './recipients.js';

/** API contract limits from plan §6.1 (shared so the compose form can mirror them). */
export const CAMPAIGN_LIMITS = {
  subjectMaxLength: 300,
  bodyMaxBytes: 100 * 1024,
  delaySecondsMax: 3600,
  hourlyLimitMax: 10_000,
  recipientsMax: 5000,
  idempotencyKeyMaxLength: 255,
  /** Uploaded lead list (.csv/.txt) size cap, checked in the browser before parsing. */
  leadFileMaxBytes: 5 * 1024 * 1024,
} as const;

const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

/** POST /api/campaigns body. Recipients are raw strings; the server normalises and dedupes. */
export const createCampaignRequestSchema = z.object({
  senderId: z.string().uuid(),
  subject: z.string().trim().min(1).max(CAMPAIGN_LIMITS.subjectMaxLength),
  bodyHtml: z
    .string()
    .refine((s) => utf8Bytes(s) <= CAMPAIGN_LIMITS.bodyMaxBytes, 'must be at most 100KB'),
  /** ISO-8601 with offset. Absent (or in the past) = start now. */
  startAt: z.string().datetime({ offset: true }).optional(),
  delaySeconds: z.number().int().min(0).max(CAMPAIGN_LIMITS.delaySecondsMax),
  hourlyLimit: z.number().int().min(1).max(CAMPAIGN_LIMITS.hourlyLimitMax),
  recipients: z
    .array(z.string().max(EMAIL_MAX_LENGTH * 2))
    .min(1)
    .max(CAMPAIGN_LIMITS.recipientsMax),
});

/** `Idempotency-Key` request header: one per compose session (the web uses a UUID). */
export const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(CAMPAIGN_LIMITS.idempotencyKeyMaxLength)
  .regex(/^[A-Za-z0-9_-]+$/, 'may only contain letters, digits, "-" and "_"');

/** 201 on creation, 200 when the Idempotency-Key was already used (same body shape). */
export const createCampaignResponseSchema = z.object({
  campaignId: z.string(),
  recipientCount: z.number().int(),
  firstSendAt: z.string(),
  lastPlannedAt: z.string(),
  warnings: z.array(z.string()),
  skipped: z.object({ invalid: z.number().int(), duplicate: z.number().int() }),
});

export type CreateCampaignRequest = z.infer<typeof createCampaignRequestSchema>;
export type CreateCampaignResponse = z.infer<typeof createCampaignResponseSchema>;
