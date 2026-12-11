import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import {
  normalizeRecipients,
  type CreateCampaignRequest,
  type CreateCampaignResponse,
} from '@app/shared';
import { AppError, serviceUnavailable } from '../../lib/errors.js';
import { BATCH } from '../../queues/names.js';
import type { Producers } from '../../queues/producers.js';
import { planSchedule } from './planner.js';
import { sanitizeEmailHtml } from './sanitize.js';

export interface CreateCampaignDeps {
  prisma: PrismaClient;
  producers: Producers;
  logger: Logger;
  maxPerHourPerSender: number;
  now?: () => number;
}

export interface CreateCampaignInput {
  userId: string;
  idempotencyKey: string;
  request: CreateCampaignRequest;
}

export interface CreateCampaignResult {
  /** false when the Idempotency-Key was already used: respond 200 instead of 201. */
  created: boolean;
  response: CreateCampaignResponse;
}

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** Validates and stores a campaign with one row per email, then queues the sends. */
export async function createCampaign(
  deps: CreateCampaignDeps,
  input: CreateCampaignInput,
): Promise<CreateCampaignResult> {
  const { prisma, producers, logger } = deps;
  const { userId, idempotencyKey, request } = input;
  const now = (deps.now ?? Date.now)();

  // A replay never re-validates or re-plans: the first request already decided everything.
  const existing = await prisma.campaign.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey } },
    select: { id: true },
  });
  if (existing) return replay(deps, existing.id);

  // 1. Normalise, dedupe, reject when nothing valid is left.
  const recipients = normalizeRecipients(request.recipients);
  if (recipients.valid.length === 0) {
    throw new AppError(
      400,
      'NO_VALID_RECIPIENTS',
      'None of the recipients is a valid email address',
      {
        invalid: recipients.invalid.slice(0, 20),
      },
    );
  }
  const warnings: string[] = [];
  if (recipients.invalid.length > 0) {
    warnings.push(`${recipients.invalid.length} invalid address(es) skipped`);
  }
  if (recipients.duplicates > 0)
    warnings.push(`${recipients.duplicates} duplicate address(es) removed`);

  // 2. Clamp the UI hourly limit to the per-sender cap.
  let hourlyLimit = request.hourlyLimit;
  if (hourlyLimit > deps.maxPerHourPerSender) {
    hourlyLimit = deps.maxPerHourPerSender;
    warnings.push(
      `Hourly limit lowered from ${request.hourlyLimit} to ${hourlyLimit} (per-sender maximum)`,
    );
  }

  // 3. Sender must belong to the user; body is sanitised.
  const sender = await prisma.sender.findFirst({
    where: { id: request.senderId, userId },
    select: { id: true },
  });
  if (!sender) throw new AppError(404, 'SENDER_NOT_FOUND', 'Sender not found');
  const bodyHtml = sanitizeEmailHtml(request.bodyHtml);

  // 4. Spread the send times.
  const delayMs = request.delaySeconds * 1000;
  const requestedStart = request.startAt ? new Date(request.startAt) : undefined;
  const planned = planSchedule({
    count: recipients.valid.length,
    startAt: requestedStart,
    delayMs,
    now,
  });
  const startAt = planned[0]!;

  // 5. One transaction: campaign + emails. Ids are generated here so step 6 needs no read-back.
  const campaignId = randomUUID();
  const emails = recipients.valid.map((toAddress, i) => ({
    id: randomUUID(),
    campaignId,
    userId,
    senderId: sender.id,
    toAddress,
    seq: i,
    plannedAt: planned[i]!,
    scheduledAt: planned[i]!,
  }));
  const chunks: (typeof emails)[] = [];
  for (let i = 0; i < emails.length; i += BATCH.insertRows)
    chunks.push(emails.slice(i, i + BATCH.insertRows));

  try {
    await prisma.$transaction([
      prisma.campaign.create({
        data: {
          id: campaignId,
          userId,
          senderId: sender.id,
          subject: request.subject,
          bodyHtml,
          startAt,
          delayMs,
          hourlyLimit,
          recipientCount: emails.length,
          idempotencyKey,
        },
      }),
      ...chunks.map((data) => prisma.email.createMany({ data })),
    ]);
  } catch (err) {
    // A concurrent request with the same key won the race: answer like a replay.
    if (isUniqueViolation(err)) {
      const winner = await prisma.campaign.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey } },
        select: { id: true },
      });
      if (winner) return replay(deps, winner.id);
    }
    throw err;
  }

  // 6. After commit: delayed send jobs + one search-index job. If Redis fails here the rows
  //    are safe; the client's retry (same key) re-enqueues, and so does boot reconciliation.
  try {
    // Delay is measured from the real enqueue time, so jobs fire at plannedAt wall-clock time.
    await producers.enqueueEmails(emails.map((e) => ({ id: e.id, runAt: e.plannedAt })));
    await producers.enqueueIndexCampaign(campaignId);
  } catch (err) {
    logger.error({ err, campaignId }, 'campaign committed but enqueue failed');
    throw serviceUnavailable(
      'Campaign saved but could not be queued yet; retry with the same Idempotency-Key',
    );
  }

  logger.info({ campaignId, userId, recipients: emails.length }, 'campaign scheduled');
  return {
    created: true,
    response: {
      campaignId,
      recipientCount: emails.length,
      firstSendAt: startAt.toISOString(),
      lastPlannedAt: planned.at(-1)!.toISOString(),
      warnings,
      skipped: { invalid: recipients.invalid.length, duplicate: recipients.duplicates },
    },
  };
}

/**
 * Same key again: return the original campaign, and re-enqueue its still-scheduled emails.
 * jobId = email.id makes existing jobs a no-op, so this only fills gaps left by a crash
 * between commit and enqueue.
 */
async function replay(deps: CreateCampaignDeps, campaignId: string): Promise<CreateCampaignResult> {
  const { prisma, producers } = deps;
  const [campaign, bounds, pending] = await Promise.all([
    prisma.campaign.findUniqueOrThrow({
      where: { id: campaignId },
      select: { recipientCount: true },
    }),
    prisma.email.aggregate({
      where: { campaignId },
      _min: { plannedAt: true },
      _max: { plannedAt: true },
    }),
    prisma.email.findMany({
      where: { campaignId, status: 'SCHEDULED' },
      select: { id: true, scheduledAt: true },
    }),
  ]);

  try {
    await producers.enqueueEmails(pending.map((e) => ({ id: e.id, runAt: e.scheduledAt })));
  } catch (err) {
    deps.logger.error({ err, campaignId }, 'replay re-enqueue failed');
    throw serviceUnavailable(
      'Campaign exists but could not be queued yet; retry with the same Idempotency-Key',
    );
  }

  return {
    created: false,
    response: {
      campaignId,
      recipientCount: campaign.recipientCount,
      firstSendAt: bounds._min.plannedAt!.toISOString(),
      lastPlannedAt: bounds._max.plannedAt!.toISOString(),
      warnings: [],
      skipped: { invalid: 0, duplicate: 0 },
    },
  };
}
