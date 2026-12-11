'use client';

import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { SLACK_RESULT } from '@app/shared';
import { toast } from '@/components/ui';
import { slackKey } from './useSlack';

/**
 * After the Slack OAuth round trip the API sends the user to `/scheduled?slack=connected|error`.
 * Shows the matching toast once, then removes the parameter so a refresh doesn't repeat it.
 */
export function SlackResultToast() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const result = params.get('slack');

  useEffect(() => {
    if (!result) return;
    if (result === SLACK_RESULT.connected) {
      toast.success('Slack connected. Rate-limit alerts will post to your channel.', {
        id: 'slack-result',
      });
      void queryClient.invalidateQueries({ queryKey: slackKey });
    } else {
      toast.error("Couldn't connect Slack. Please try again.", { id: 'slack-result' });
    }
    const rest = new URLSearchParams(params);
    rest.delete('slack');
    const qs = rest.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  }, [result, params, pathname, router, queryClient]);

  return null;
}
