import { z } from 'zod';

/**
 * Every API error uses this one JSON shape (plan §12):
 * `{ error: { code, message, details? } }`.
 */
export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;

export * from './auth.js';
export * from './campaign.js';
export * from './email.js';
export * from './recipients.js';
export * from './sender.js';
export * from './slack.js';
