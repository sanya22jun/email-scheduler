import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SlackStatus } from '@app/shared';
import { api } from '@/lib/api';

export const slackKey = ['slack', 'status'] as const;

/** Where "Connect Slack" goes: the API redirects on to Slack's consent screen. */
export const SLACK_CONNECT_URL = '/api/integrations/slack/connect';

/** GET /api/integrations/slack/status */
export function useSlackStatus() {
  return useQuery({
    queryKey: slackKey,
    queryFn: ({ signal }) => api<SlackStatus>('/integrations/slack/status', { signal }),
    staleTime: 60_000,
  });
}

/** POST /api/integrations/slack/test: queues a test message (202). */
export function useSlackTest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ queued: boolean }>('/integrations/slack/test', { method: 'POST' }),
    // A 409 SLACK_INACTIVE means our cached status is stale.
    onSettled: () => queryClient.invalidateQueries({ queryKey: slackKey }),
  });
}

/** DELETE /api/integrations/slack: revokes the token (best effort) and forgets the webhook. */
export function useSlackDisconnect() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>('/integrations/slack', { method: 'DELETE' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: slackKey }),
  });
}

/** "#new-channel" or "new-channel" → "#new-channel". */
export const channelLabel = (name?: string) => (name ? `#${name.replace(/^#/, '')}` : 'Slack');
