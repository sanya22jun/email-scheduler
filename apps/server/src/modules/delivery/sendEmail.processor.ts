import type { PrismaClient } from '@prisma/client';
import { DelayedError, UnrecoverableError, type Job } from 'bullmq';
import nodemailer from 'nodemailer';
import type { Logger } from 'pino';
import type {
  EmailSendJobData,
  SenderLimitPayload,
  SlackNotifyJobData,
} from '../../queues/names.js';
import type { TransportCache } from '../senders/transport.js';
import type { SlotReservation, Throttle } from '../throttle/reserveSlot.js';
import { DELIVERY_STATE_UNKNOWN, type StateMachine } from './stateMachine.js';

export type SendOutcome =
  'sent' | 'noop:missing' | 'noop:already-final' | 'noop:not-claimed' | 'noop:claim-lost';

/** A slot this close to now counts as "due" (absorbs timer jitter between Redis and workers). */
export const SLOT_DUE_TOLERANCE_MS = 50;

export interface SendEmailDeps {
  prisma: PrismaClient;
  states: StateMachine;
  transports: Pick<TransportCache, 'get'>;
  throttle: Pick<Throttle, 'reserve' | 'config'>;
  /** Enqueue only; the send path never waits on Elasticsearch or Slack (plan §17). */
  enqueueIndexEmail: (emailId: string) => Promise<void>;
  enqueueSlack: (data: SlackNotifyJobData) => Promise<void>;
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
 * the trigger. Throw → BullMQ retry (until attempts run out); UnrecoverableError → failed now;
 * DelayedError → moved to its reserved slot (not an attempt).
 */
export function createSendEmailProcessor(deps: SendEmailDeps) {
  const now = deps.now ?? (() => new Date());

  return async function processSendEmail(
    job: Job<EmailSendJobData>,
    token?: string,
  ): Promise<SendOutcome> {
    const { emailId } = job.data;
    const log = deps.logger.child({ emailId, jobId: job.id, attempt: job.attemptsMade + 1 });

    const email = await deps.prisma.email.findUnique({
      where: { id: emailId },
      include: {
        campaign: {
          select: { id: true, subject: true, bodyHtml: true, delayMs: true, hourlyLimit: true },
        },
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

    // --- THROTTLE (plan §7) ---------------------------------------------------------------
    // A job keeps the slot it reserved: it never reserves twice (which would double-count
    // against the caps). A fresh slot is reserved only when the job has none: on first run,
    // or after an SMTP retry cleared it.
    if (job.data.slotAt === undefined) {
      const slot = await deps.throttle.reserve({
        senderId: email.sender.id,
        campaignId: email.campaign.id,
        campaignGapMs: email.campaign.delayMs,
        campaignMax: email.campaign.hourlyLimit,
      });
      if (slot.notify)
        await safeEnqueueSlack(deps, senderLimitJob(email, slot, deps.throttle.config), log);

      if (slot.slotAt - Date.now() > SLOT_DUE_TOLERANCE_MS) {
        await job.updateData({ ...job.data, slotAt: slot.slotAt });
        // scheduledAt always shows the real send time; deferCount (the "Throttled" pill)
        // only counts pushes into a later rate window.
        await deps.prisma.email.updateMany({
          where: { id: emailId, status: 'SCHEDULED' },
          data: {
            scheduledAt: new Date(slot.slotAt),
            ...(slot.deferred ? { deferCount: { increment: 1 } } : {}),
          },
        });
        await safeEnqueueIndex(deps, emailId, log);
        log.debug(
          { slotAt: new Date(slot.slotAt).toISOString(), deferred: slot.deferred },
          'postponed to reserved slot',
        );
        await job.moveToDelayed(slot.slotAt, token);
        throw new DelayedError();
      }
    } else if (job.data.slotAt - Date.now() > SLOT_DUE_TOLERANCE_MS) {
      // Woke before its slot (e.g. clock skew between hosts): wait for the same slot again.
      await job.moveToDelayed(job.data.slotAt, token);
      throw new DelayedError();
    }

    // --- CLAIM ----------------------------------------------------------------------------
    const claimToken = `${job.id}#${job.attemptsStarted}`;
    if (!(await deps.states.claim(emailId, claimToken))) return 'noop:not-claimed';

    // --- SEND -----------------------------------------------------------------------------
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
        // The retry must reserve a fresh slot: this one has been used.
        const { slotAt: _used, ...rest } = job.data;
        await job.updateData(rest);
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

function senderLimitJob(
  email: {
    userId: string;
    sender: { id: string; fromEmail: string };
    campaign: { id: string; subject: string };
  },
  slot: SlotReservation,
  cfg: { senderMax: number; windowMs: number },
): SlackNotifyJobData {
  const window = slot.notifyWindow ?? slot.window;
  const windowStart = window * cfg.windowMs;
  const payload: SenderLimitPayload = {
    senderId: email.sender.id,
    senderEmail: email.sender.fromEmail,
    campaignId: email.campaign.id,
    campaignSubject: email.campaign.subject,
    limit: cfg.senderMax,
    windowStart: new Date(windowStart).toISOString(),
    windowEnd: new Date(windowStart + cfg.windowMs).toISOString(),
    resumeAt: new Date(windowStart + cfg.windowMs).toISOString(),
  };
  return { userId: email.userId, kind: 'SENDER_LIMIT', payload: { ...payload } };
}

async function safeEnqueueIndex(deps: SendEmailDeps, emailId: string, log: Logger) {
  try {
    await deps.enqueueIndexEmail(emailId);
  } catch (err) {
    // Indexing is best effort here; `pnpm reindex` repairs a missed update.
    log.warn({ err }, 'failed to enqueue search-index job');
  }
}

async function safeEnqueueSlack(deps: SendEmailDeps, data: SlackNotifyJobData, log: Logger) {
  try {
    await deps.enqueueSlack(data);
  } catch (err) {
    // A Slack outage or Redis hiccup must never block sending.
    log.warn({ err }, 'failed to enqueue slack notification');
  }
}
