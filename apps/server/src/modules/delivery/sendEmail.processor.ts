import type { PrismaClient } from '@prisma/client';
import { UnrecoverableError, type Job } from 'bullmq';
import nodemailer from 'nodemailer';
import type { Logger } from 'pino';
import type { EmailSendJobData } from '../../queues/names.js';
import type { TransportCache } from '../senders/transport.js';
import { DELIVERY_STATE_UNKNOWN, type StateMachine } from './stateMachine.js';

export type SendOutcome =
  'sent' | 'noop:missing' | 'noop:already-final' | 'noop:not-claimed' | 'noop:claim-lost';

export interface SendEmailDeps {
  prisma: PrismaClient;
  states: StateMachine;
  transports: Pick<TransportCache, 'get'>;
  /** Enqueue only; the send path never waits on Elasticsearch (plan §17). */
  enqueueIndexEmail: (emailId: string) => Promise<void>;
  logger: Logger;
  now?: () => Date;
}

interface SmtpLikeError {
  responseCode?: number;
  message?: string;
}

/** SMTP 5xx replies are permanent (bad mailbox, rejected content, auth): retrying won't help. */
export function isPermanentSmtpError(err: unknown): boolean {
  const code = (err as SmtpLikeError | null)?.responseCode;
  return typeof code === 'number' && code >= 500 && code < 600;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Deterministic Message-ID: a resend of the same email row would be recognisable. */
export const messageIdFor = (emailId: string) => `<${emailId}@scheduler.local>`;

/**
 * email-send processor (plan §6.2). Idempotent: the Postgres row decides, BullMQ only delivers
 * the trigger. Throw → BullMQ retry (until attempts run out); UnrecoverableError → failed now.
 */
export function createSendEmailProcessor(deps: SendEmailDeps) {
  const now = deps.now ?? (() => new Date());

  return async function processSendEmail(
    job: Job<EmailSendJobData>,
    _token?: string,
  ): Promise<SendOutcome> {
    const { emailId } = job.data;
    const log = deps.logger.child({ emailId, jobId: job.id, attempt: job.attemptsMade + 1 });

    const email = await deps.prisma.email.findUnique({
      where: { id: emailId },
      include: {
        campaign: { select: { subject: true, bodyHtml: true } },
        sender: {
          select: {
            id: true,
            fromEmail: true,
            smtpHost: true,
            smtpPort: true,
            smtpUser: true,
            smtpPassEnc: true,
          },
        },
      },
    });
    if (!email) return 'noop:missing';
    if (email.status === 'SENT' || email.status === 'FAILED') return 'noop:already-final';

    if (email.status === 'SENDING') {
      // A previous runner claimed it and never finished (crash mid-SMTP or a stalled job).
      // The mail may already be out, so fail it rather than risk a duplicate.
      await deps.states.markStateUnknown(emailId, now());
      await safeEnqueueIndex(deps, emailId, log);
      log.warn('found email already SENDING; marked failed (delivery state unknown)');
      throw new UnrecoverableError(DELIVERY_STATE_UNKNOWN);
    }

    // THROTTLE (Phase 7): reserve a send slot here; if it is in the future,
    // job.moveToDelayed(slot, token) + throw DelayedError.

    const claimToken = `${job.id}#${job.attemptsStarted}`;
    if (!(await deps.states.claim(emailId, claimToken))) return 'noop:not-claimed';

    try {
      let info: Awaited<ReturnType<ReturnType<TransportCache['get']>['sendMail']>>;
      try {
        info = await deps.transports.get(email.sender).sendMail({
          from: email.sender.fromEmail,
          to: email.toAddress,
          subject: email.campaign.subject,
          html: email.campaign.bodyHtml,
          messageId: messageIdFor(email.id),
        });
      } catch (err) {
        const permanent = isPermanentSmtpError(err);
        const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        if (permanent || lastAttempt) {
          await deps.states.markFailed(emailId, claimToken, messageOf(err), now());
          log.error({ err, permanent }, 'send failed permanently');
          throw permanent ? new UnrecoverableError(messageOf(err)) : err;
        }
        await deps.states.releaseForRetry(emailId, claimToken, messageOf(err));
        log.warn({ err }, 'send failed, will retry');
        throw err;
      }

      // The mail is out. A DB error from here on must NOT release the claim (that would resend):
      // the row stays SENDING and the retry turns it into FAILED 'delivery_state_unknown'.
      const previewUrl = nodemailer.getTestMessageUrl(
        info as Parameters<typeof nodemailer.getTestMessageUrl>[0],
      );
      const recorded = await deps.states.markSent(emailId, claimToken, {
        messageId: typeof info.messageId === 'string' ? info.messageId : messageIdFor(email.id),
        previewUrl: previewUrl || null,
        sentAt: now(),
      });
      if (!recorded) {
        log.warn('sent, but the claim was taken over before recording it');
        return 'noop:claim-lost';
      }
      log.info({ to: email.toAddress, previewUrl: previewUrl || undefined }, 'email sent');
      return 'sent';
    } finally {
      await safeEnqueueIndex(deps, emailId, log);
    }
  };
}

async function safeEnqueueIndex(deps: SendEmailDeps, emailId: string, log: Logger) {
  try {
    await deps.enqueueIndexEmail(emailId);
  } catch (err) {
    // Indexing is best effort here; `pnpm reindex` repairs a missed update.
    log.warn({ err }, 'failed to enqueue search-index job');
  }
}
