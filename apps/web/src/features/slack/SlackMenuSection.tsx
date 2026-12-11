'use client';

import { CircleAlert, Hash, Send, Unplug } from 'lucide-react';
import { MenuItem, MenuLabel, Skeleton, toast } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import {
  channelLabel,
  SLACK_CONNECT_URL,
  useSlackDisconnect,
  useSlackStatus,
  useSlackTest,
} from './useSlack';

/**
 * The Slack part of the user menu (plan §13.2): "Connect Slack", or the connected channel with
 * "Send test message" and "Disconnect". A webhook Slack stopped accepting asks for a reconnect.
 */
export function SlackMenuSection() {
  const status = useSlackStatus();
  const test = useSlackTest();
  const disconnect = useSlackDisconnect();

  // Full navigation: the API answers with a redirect to Slack's consent screen.
  const connect = () => window.location.assign(SLACK_CONNECT_URL);

  if (!status.data) {
    return (
      <>
        <MenuLabel>Slack</MenuLabel>
        {status.isError ? (
          <MenuItem onSelect={() => void status.refetch()}>
            <CircleAlert /> Couldn&apos;t load Slack status · Retry
          </MenuItem>
        ) : (
          <div className="px-2.5 py-2" aria-busy="true">
            <Skeleton className="h-4 w-32" />
          </div>
        )}
      </>
    );
  }

  const s = status.data;
  if (!s.connected) {
    return (
      <>
        <MenuLabel>Slack</MenuLabel>
        <MenuItem onSelect={connect}>
          <Hash /> Connect Slack
        </MenuItem>
      </>
    );
  }

  const where = `${channelLabel(s.channelName)}${s.teamName ? ` · ${s.teamName}` : ''}`;
  return (
    <>
      <MenuLabel className="normal-case tracking-normal">
        <span className="block text-[11px] tracking-wide uppercase">Slack</span>
        <span className="block truncate pt-0.5 text-xs text-ink-soft" title={where}>
          {s.active === false ? 'Disconnected by Slack: ' : 'Connected to '}
          {where}
        </span>
      </MenuLabel>
      {s.active === false ? (
        <MenuItem onSelect={connect}>
          <CircleAlert className="text-failed-fg" /> Reconnect Slack
        </MenuItem>
      ) : (
        <MenuItem
          disabled={test.isPending}
          onSelect={() =>
            test.mutate(undefined, {
              onSuccess: () => toast.success(`Test message sent to ${channelLabel(s.channelName)}`),
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
        >
          <Send /> Send test message
        </MenuItem>
      )}
      <MenuItem
        disabled={disconnect.isPending}
        onSelect={() =>
          disconnect.mutate(undefined, {
            onSuccess: () => toast.success('Slack disconnected'),
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
      >
        <Unplug /> Disconnect
      </MenuItem>
    </>
  );
}
