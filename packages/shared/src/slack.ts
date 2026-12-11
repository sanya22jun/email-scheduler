import { z } from 'zod';

/** GET /api/integrations/slack/status */
export const slackStatusSchema = z.object({
  connected: z.boolean(),
  teamName: z.string().optional(),
  channelName: z.string().optional(),
  /** false after Slack rejected the webhook (revoked, channel archived…): reconnect needed. */
  active: z.boolean().optional(),
});
export type SlackStatus = z.infer<typeof slackStatusSchema>;

/** `?slack=` values the web app reads after the OAuth round trip. */
export const SLACK_RESULT = { connected: 'connected', error: 'error' } as const;
