import { z } from 'zod';

/**
 * Every API error uses this one JSON shape (plan §12):
 * `{ error: { code, message, details? } }`.
 * Domain schemas (campaign, email, auth, slack) are added in later phases.
 */
export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;
