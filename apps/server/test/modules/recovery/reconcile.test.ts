import { UnrecoverableError, Worker } from 'bullmq';
import { pino } from 'pino';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createStateMachine,
  DELIVERY_STATE_UNKNOWN,
} from '../../../src/modules/delivery/stateMachine.js';
import { reconcile, type ReconcileDeps } from '../../../src/modules/recovery/reconcile.js';
import { QUEUE } from '../../../src/queues/names.js';
import { createTestPrisma, createTestUser } from '../../support/db.js';
import {
  createCampaignWithEmails,
  createTestSender,
  type EmailFixture,
} from '../../support/fixtures.js';
import { createTestQueues } from '../../support/queues.js';

/** Boot reconciliation against real Postgres + Redis (BullMQ under a unique test prefix). */
const prisma = createTestPrisma();
const queues = createTestQueues();
const queue = queues.producers.queues.emailSend;
afterAll(async () => {
  await queues.cleanup();
  await prisma.$disconnect();
});

async function seed(emails: EmailFixture[]) {
  const user = await createTestUser(prisma);
  const sender = await createTestSender(prisma, user);
  const { emailIds } = await createCampaignWithEmails(prisma, user, sender.id, emails);
  const deps: ReconcileDeps = {
    prisma,
    redis: queues.connection,
    queue,
    enqueueEmails: (e) => queues.producers.enqueueEmails(e),
    states: createStateMachine(prisma),
    logger: pino({ level: 'silent' }),
    lockMs: 60_000,
    lockKey: `${queues.prefix}:lock:reconcile`,
    // The test database is shared by files running in parallel: only touch this user's rows.
    scope: { userId: user.id },
  };
  return { emailIds, deps };
}
const row = (id: string) => prisma.email.findUniqueOrThrow({ where: { id } });
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);

describe('boot reconciliation', () => {
  it('re-adds a delayed job that disappeared from Redis, with the same jobId and remaining delay', async () => {
    const at = inMinutes(10);
    const { emailIds, deps } = await seed([{ scheduledAt: at }, { scheduledAt: at }]);
    await queues.producers.enqueueEmails(emailIds.map((id) => ({ id, runAt: at })));
    await queue.remove(emailIds[0]!); // "Redis lost it"

    const result = await reconcile(deps);
    expect(result).toMatchObject({
      skipped: false,
      checked: 2,
      readded: 1,
      replaced: 0,
      unknown: 0,
    });

    const job = await queue.getJob(emailIds[0]!);
    expect(job!.id).toBe(emailIds[0]);
    expect(await job!.getState()).toBe('delayed');
    expect(job!.opts.delay).toBeGreaterThan(9 * 60_000);
    expect(job!.opts.delay).toBeLessThanOrEqual(10 * 60_000);
  });

  it('an overdue SCHEDULED email (missed while down) is re-added to run now', async () => {
    const { emailIds, deps } = await seed([{ scheduledAt: inMinutes(-5) }]);
    await reconcile(deps);
    const job = await queue.getJob(emailIds[0]!);
    expect(job!.opts.delay).toBe(0);
    expect(await job!.getState()).toBe('waiting');
  });

  it('replaces a stale completed/failed job that still holds the jobId of a SCHEDULED email', async () => {
    const { emailIds, deps } = await seed([{ scheduledAt: inMinutes(5) }]);
    const id = emailIds[0]!;
    // Leave a FAILED job behind under the email's jobId (e.g. a crash between the job
    // finishing and the row being updated).
    const worker = new Worker(
      QUEUE.emailSend,
      async () => {
        throw new UnrecoverableError('stale');
      },
      { connection: queues.workerConnection(), prefix: queues.prefix },
    );
    const failed = new Promise<void>((resolve) => worker.once('failed', () => resolve()));
    await queues.producers.enqueueEmails([{ id, runAt: new Date() }]);
    await failed;
    await worker.close();
    expect(await (await queue.getJob(id))!.getState()).toBe('failed');

    const result = await reconcile(deps);
    expect(result.replaced).toBe(1);
    expect(await (await queue.getJob(id))!.getState()).toBe('delayed');
  });

  it('marks a SENDING row with no job FAILED delivery_state_unknown', async () => {
    const { emailIds, deps } = await seed([{ status: 'SENDING', claimToken: 'gone#1' }]);
    const result = await reconcile(deps);
    expect(result.unknown).toBe(1);
    const r = await row(emailIds[0]!);
    expect(r.status).toBe('FAILED');
    expect(r.error).toBe(DELIVERY_STATE_UNKNOWN);
    expect(r.failedAt).not.toBeNull();
  });

  it('leaves a SENDING row alone while its job still exists (the processor resolves it)', async () => {
    const { emailIds, deps } = await seed([{ status: 'SENDING', claimToken: 'x#1' }]);
    await queues.producers.enqueueEmails([{ id: emailIds[0]!, runAt: inMinutes(1) }]);
    const result = await reconcile(deps);
    expect(result.unknown).toBe(0);
    expect((await row(emailIds[0]!)).status).toBe('SENDING');
  });

  it('running it twice changes nothing the second time', async () => {
    const at = inMinutes(3);
    const { emailIds, deps } = await seed([
      { scheduledAt: at },
      { scheduledAt: at },
      { status: 'SENDING', claimToken: 'lost#1' },
      { status: 'SENT', sentAt: new Date() },
    ]);
    const first = await reconcile(deps);
    expect(first).toMatchObject({ readded: 2, unknown: 1 });
    const before = await prisma.email.findMany({
      where: { id: { in: emailIds } },
      orderBy: { id: 'asc' },
    });

    const second = await reconcile(deps);
    expect(second).toMatchObject({ readded: 0, replaced: 0, unknown: 0 });
    const after = await prisma.email.findMany({
      where: { id: { in: emailIds } },
      orderBy: { id: 'asc' },
    });
    expect(after).toEqual(before);
    expect(await queue.getJobCountByTypes('delayed')).toBeGreaterThanOrEqual(2);
  });

  it('pages through every SCHEDULED row', async () => {
    const { emailIds, deps } = await seed(
      Array.from({ length: 7 }, (_, i) => ({ scheduledAt: inMinutes(20 + (i % 3)) })),
    );
    const result = await reconcile({ ...deps, batchSize: 2 });
    expect(result.readded).toBe(7);
    for (const id of emailIds) expect(await queue.getJob(id)).toBeTruthy();
  });

  it('skips when another instance holds the lock, and releases its own lock when done', async () => {
    const { deps } = await seed([{ scheduledAt: inMinutes(4) }]);
    await queues.connection.set(deps.lockKey!, 'someone-else', 'PX', 60_000);
    expect((await reconcile(deps)).skipped).toBe(true);
    expect(await queues.connection.get(deps.lockKey!)).toBe('someone-else');

    await queues.connection.del(deps.lockKey!);
    expect((await reconcile(deps)).skipped).toBe(false);
    expect(await queues.connection.exists(deps.lockKey!)).toBe(0);
  });
});
