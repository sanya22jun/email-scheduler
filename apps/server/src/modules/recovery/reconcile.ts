import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { EmailSendJobData } from '../../queues/names.js';
import type { EmailToEnqueue } from '../../queues/producers.js';
import type { StateMachine } from '../delivery/stateMachine.js';

/**
 * Boot-time reconciliation (plan §6.4). Runs ONCE per worker start; it is not a scheduler and
 * never loops or polls. Postgres is the source of truth: every SCHEDULED email must have a
 * live job in Redis, and a SENDING email whose job is gone can only be failed safely.
 *
 *  SCHEDULED, job missing              → re-add (same jobId, remaining delay)
 *  SCHEDULED, job completed / failed   → remove the stale job, re-add
 *  SCHEDULED, job waiting/delayed/active → leave it
 *  SENDING,   job missing/completed/failed → FAILED 'delivery_state_unknown'
 *  SENDING,   job still present        → leave it: when the stalled job re-runs, the
 *                                         processor fails it the same way (never resends)
 */

export interface ReconcileDeps {
  prisma: PrismaClient;
  /** Lock connection. */
  redis: Redis;
  queue: Queue<EmailSendJobData>;
  enqueueEmails: (emails: readonly EmailToEnqueue[]) => Promise<void>;
  states: Pick<StateMachine, 'markStateUnknown'>;
  logger: Logger;
  lockMs: number;
  lockKey?: string;
  batchSize?: number;
  /** Narrows which emails are reconciled (tests run against a shared database). */
  scope?: Prisma.EmailWhereInput;
}

export interface ReconcileResult {
  skipped: boolean;
  checked: number;
  readded: number;
  replaced: number;
  unknown: number;
}

const FINISHED_STATES = new Set(['completed', 'failed', 'unknown']);

// Delete the lock only if we still own it.
const RELEASE_LOCK = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`;

export async function reconcile(deps: ReconcileDeps): Promise<ReconcileResult> {
  const lockKey = deps.lockKey ?? 'lock:reconcile';
  const batchSize = deps.batchSize ?? 1000;
  const result: ReconcileResult = {
    skipped: false,
    checked: 0,
    readded: 0,
    replaced: 0,
    unknown: 0,
  };

  const owner = randomUUID();
  const locked = await deps.redis.set(lockKey, owner, 'PX', deps.lockMs, 'NX');
  if (locked !== 'OK') {
    deps.logger.info('reconcile skipped: another worker instance holds the lock');
    return { ...result, skipped: true };
  }

  try {
    // 1. SCHEDULED emails, paged by (scheduledAt, id).
    let cursor: { scheduledAt: Date; id: string } | null = null;
    for (;;) {
      const page: { id: string; scheduledAt: Date }[] = await deps.prisma.email.findMany({
        where: {
          AND: [deps.scope ?? {}],
          status: 'SCHEDULED',
          ...(cursor
            ? {
                OR: [
                  { scheduledAt: { gt: cursor.scheduledAt } },
                  { scheduledAt: cursor.scheduledAt, id: { gt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
        take: batchSize,
        select: { id: true, scheduledAt: true },
      });
      if (page.length === 0) break;
      result.checked += page.length;

      const toAdd: EmailToEnqueue[] = [];
      for (const email of page) {
        const job = await deps.queue.getJob(email.id);
        if (!job) {
          toAdd.push({ id: email.id, runAt: email.scheduledAt });
          result.readded += 1;
          continue;
        }
        if (FINISHED_STATES.has(await job.getState())) {
          await job.remove();
          toAdd.push({ id: email.id, runAt: email.scheduledAt });
          result.replaced += 1;
        }
      }
      if (toAdd.length > 0) await deps.enqueueEmails(toAdd);

      const last = page.at(-1)!;
      cursor = { scheduledAt: last.scheduledAt, id: last.id };
      if (page.length < batchSize) break;
    }

    // 2. SENDING emails with no live job: the outcome is unknowable, fail them (at-most-once).
    let sendingCursor: string | null = null;
    for (;;) {
      const page: { id: string }[] = await deps.prisma.email.findMany({
        where: {
          AND: [deps.scope ?? {}],
          status: 'SENDING',
          ...(sendingCursor ? { id: { gt: sendingCursor } } : {}),
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true },
      });
      if (page.length === 0) break;
      result.checked += page.length;

      for (const email of page) {
        const job = await deps.queue.getJob(email.id);
        const live = job && !FINISHED_STATES.has(await job.getState());
        if (!live && (await deps.states.markStateUnknown(email.id, new Date())))
          result.unknown += 1;
      }
      sendingCursor = page.at(-1)!.id;
      if (page.length < batchSize) break;
    }

    deps.logger.info(
      {
        'reconcile.checked': result.checked,
        'reconcile.readded': result.readded + result.replaced,
        'reconcile.replaced': result.replaced,
        'reconcile.unknown': result.unknown,
      },
      'reconcile finished',
    );
    return result;
  } finally {
    await deps.redis.eval(RELEASE_LOCK, 1, lockKey, owner);
  }
}
