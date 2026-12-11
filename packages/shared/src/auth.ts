import { z } from 'zod';

/** GET /api/auth/me */
export const meResponseSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  avatarUrl: z.string().nullable(),
});

export type MeResponse = z.infer<typeof meResponseSchema>;
