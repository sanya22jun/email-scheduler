import type { PrismaClient } from '@prisma/client';
import { UnrecoverableError, type Job } from 'bullmq';
import type { Logger } from 'pino';
import type { SenderLimitPayload, SlackNotifyJobData } from '../../queues/names.js';
import { senderLimitMessage, testMessage, type SlackMessage } from './messages.js';
import type { FetchLike } from './oauth.js';

export interface NotifierDeps {
  prisma: PrismaClient;
  decrypt: (enc: string) => string;
  logger: Logger;
  timeoutMs: number;
  fetch?: FetchLike;
}

export type NotifyOutcome =
  'posted' | 'skipped:no-integration' | 'skipped:inactive' | 'deactivated';

/** Slack answers these when the webhook will never work again (revoked, removed, archived). */
const DEAD_WEBHOOK = new Set([403, 404, 410]);

/**
 * slack-notify processor (plan §9). The integration is read at processing time, never cached,
 * so connecting or disconnecting takes effect on the very next message.
 *  - no integration / inactive → complete silently
 *  - 403/404/410 → mark inactive, complete (reconnecting re-activates it)
 *  - 429/5xx/network → throw, BullMQ retries with backoff
 *  - other 4xx (a bad payload: our bug) → fail without retrying
 */
export function createNotifierProcessor(deps: NotifierDeps) {
  const doFetch: FetchLike = deps.fetch ?? ((input, init) => fetch(input, init));

  return async function processSlackNotify(job: Job<SlackNotifyJobData>): Promise<NotifyOutcome> {
    const { userId, kind } = job.data;
    const log = deps.logger.child({ jobId: job.id, userId, kind });

    const integration = await deps.prisma.slackIntegration.findUnique({ where: { userId } });
    if (!integration) {
      log.debug('no slack integration; skipping');
      return 'skipped:no-integration';
    }
    if (!integration.active) {
      log.debug('slack integration inactive; skipping');
      return 'skipped:inactive';
    }

    const message: SlackMessage =
      kind === 'SENDER_LIMIT'
        ? senderLimitMessage(job.data.payload as unknown as SenderLimitPayload)
        : testMessage(integration.channelName);

    const res = await doFetch(deps.decrypt(integration.webhookUrlEnc), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(deps.timeoutMs),
    });
    if (res.ok) {
      log.info('slack message posted');
      return 'posted';
    }

    const reason = (await res.text().catch(() => '')).slice(0, 200);
    if (DEAD_WEBHOOK.has(res.status)) {
      // Only deactivate the integration this message was for: a reconnect in the meantime
      // (new webhook) must not be switched off by an old failure.
      await deps.prisma.slackIntegration.updateMany({
        where: { id: integration.id, webhookUrlEnc: integration.webhookUrlEnc },
        data: { active: false },
      });
      log.warn({ status: res.status, reason }, 'slack webhook rejected; integration deactivated');
      return 'deactivated';
    }
    if (res.status === 429 || res.status >= 500) {
      throw new Error(`slack webhook HTTP ${res.status}: ${reason}`);
    }
    throw new UnrecoverableError(`slack webhook HTTP ${res.status}: ${reason}`);
  };
}
