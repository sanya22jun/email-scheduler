import { z } from 'zod';

export const emailStatusSchema = z.enum(['SCHEDULED', 'SENDING', 'SENT', 'FAILED']);
export type EmailStatus = z.infer<typeof emailStatusSchema>;

/** Scheduled tab = SCHEDULED + SENDING; Sent tab = SENT + FAILED (plan §4). */
export const emailTabSchema = z.enum(['scheduled', 'sent']);
export type EmailTab = z.infer<typeof emailTabSchema>;

/** Optional filter inside a tab: Sent → sent | failed; Scheduled → throttled. */
export const emailFilterSchema = z.enum(['sent', 'failed', 'throttled']);
export type EmailFilter = z.infer<typeof emailFilterSchema>;

export const EMAIL_LIST_LIMITS = { defaultLimit: 25, maxLimit: 100 } as const;

/** A filter belongs to one tab: sent|failed on Sent, throttled on Scheduled. */
const filterMatchesTab = (q: { tab: EmailTab; status?: EmailFilter }) =>
  q.status === undefined ||
  (q.tab === 'sent' ? q.status !== 'throttled' : q.status === 'throttled');
const filterTabMessage = {
  message: 'status must be sent|failed on the sent tab, throttled on the scheduled tab',
  path: ['status'],
};

/** GET /api/emails query. */
export const listEmailsQuerySchema = z
  .object({
    tab: emailTabSchema,
    status: emailFilterSchema.optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(EMAIL_LIST_LIMITS.maxLimit)
      .default(EMAIL_LIST_LIMITS.defaultLimit),
  })
  .refine(filterMatchesTab, filterTabMessage);
export type ListEmailsQuery = z.infer<typeof listEmailsQuerySchema>;

export const SEARCH_LIMITS = { maxQueryLength: 200 } as const;

/**
 * GET /api/emails/search query: the list's tab and filter plus `q`. Returns the same
 * ListEmailsResponse as the list endpoint.
 */
export const searchEmailsQuerySchema = z
  .object({
    q: z.string().trim().min(1, 'Type something to search').max(SEARCH_LIMITS.maxQueryLength),
    tab: emailTabSchema,
    status: emailFilterSchema.optional(),
    cursor: z.string().max(1024).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(EMAIL_LIST_LIMITS.maxLimit)
      .default(EMAIL_LIST_LIMITS.defaultLimit),
  })
  .refine(filterMatchesTab, filterTabMessage);
export type SearchEmailsQuery = z.infer<typeof searchEmailsQuerySchema>;

/** One row in the Scheduled/Sent lists (also returned by search). Dates are ISO strings. */
export const emailListItemSchema = z.object({
  id: z.string(),
  campaignId: z.string(),
  toAddress: z.string(),
  subject: z.string(),
  snippet: z.string(),
  senderEmail: z.string(),
  status: emailStatusSchema,
  plannedAt: z.string(),
  scheduledAt: z.string(),
  sentAt: z.string().nullable(),
  failedAt: z.string().nullable(),
  deferCount: z.number().int(),
  /** Pushed into a later rate-limit window at least once (UI "Throttled"). */
  throttled: z.boolean(),
});
export type EmailListItem = z.infer<typeof emailListItemSchema>;

export const listEmailsResponseSchema = z.object({
  items: z.array(emailListItemSchema),
  /** Opaque keyset cursor for the next page; null when there are no more rows. */
  nextCursor: z.string().nullable(),
});
export type ListEmailsResponse = z.infer<typeof listEmailsResponseSchema>;

/** GET /api/emails/stats — sidebar counts. scheduled includes SENDING. */
export const emailStatsSchema = z.object({
  scheduled: z.number().int(),
  sent: z.number().int(),
  failed: z.number().int(),
});
export type EmailStats = z.infer<typeof emailStatsSchema>;

/** GET /api/emails/:id */
export const emailDetailSchema = emailListItemSchema.extend({
  bodyHtml: z.string(),
  messageId: z.string().nullable(),
  previewUrl: z.string().nullable(),
  error: z.string().nullable(),
  sender: z.object({ id: z.string(), label: z.string(), fromEmail: z.string() }),
  campaign: z.object({
    id: z.string(),
    subject: z.string(),
    startAt: z.string(),
    delayMs: z.number().int(),
    hourlyLimit: z.number().int(),
    recipientCount: z.number().int(),
  }),
});
export type EmailDetail = z.infer<typeof emailDetailSchema>;
