import { randomBytes } from 'node:crypto';
import { Worker, type Job } from 'bullmq';
import { pino } from 'pino';
import { afterAll, describe, expect, it } from 'vitest';
import { createSecretBox } from '../../src/lib/crypto.js';
import { createSendEmailProcessor } from '../../src/modules/delivery/sendEmail.processor.js';
import { createStateMachine } from '../../src/modules/delivery/stateMachine.js';
import { createTransportCache } from '../../src/modules/senders/transport.js';
import { QUEUE, type EmailSendJobData } from '../../src/queues/names.js';
import { createTestPrisma, createTestUser } from '../support/db.js';
import { createCampaignWithEmails, createTestSender } from '../support/fixtures.js';
import { createTestQueues } from '../support/queues.js';

/** End to end through real Redis + BullMQ: delayed jobs fire at their time and get sent once. */
const prisma = createTestPrisma();
const queues = createTestQueues();
afterAll(async () => {
  await queues.cleanup();
  await prisma.$disconnect();
});

function startWorker(opts: { concurrency?: number; sendDelayMs?: number } = {}) {
  const box = createSecretBox(randomBytes(32).toString('base64'));
  const dryRun = createTransportCache({ dryRun: true, maxConnections: 2, decrypt: box.decrypt });
  const sent: string[] = [];
  const transports = {
    get: (sender: Parameters<typeof dryRun.get>[0]) => {
      const t = dryRun.get(sender);
      return {
        sendMail: async (mail: Parameters<typeof t.sendMail>[0]) => {
          if (opts.sendDelayMs) await new Promise((r) => setTimeout(r, opts.sendDelayMs));
          sent.push(String(mail.to));
          return t.sendMail(mail);
        },
      } as unknown as typeof t;
    },
  };
  const worker = new Worker<EmailSendJobData>(
    QUEUE.emailSend,
    createSendEmailProcessor({
      prisma,
      states: createStateMachine(prisma),
      transports,
      enqueueIndexEmail: queues.producers.enqueueIndexEmail,
      logger: pino({ level: 'silent' }),
    }),
    {
      connection: queues.workerConnection(),
      prefix: queues.prefix,
      concurrency: opts.concurrency ?? 5,
    },
  );
  return { worker, sent };
}

/** Resolves once `n` jobs have completed or failed (event-driven, no polling). */
function settled(worker: Worker, n: number) {
  return new Promise<Job[]>((resolve) => {
    const done: Job[] = [];
    const onDone = (job: Job | undefined) => {
      if (job) done.push(job);
      if (done.length === n) resolve(done);
    };
    worker.on('completed', onDone);
    worker.on('failed', onDone);
  });
}

describe('email-send worker', () => {
  it('delivers delayed jobs at their scheduled time, exactly once each', async () => {
    const user = await createTestUser(prisma);
    const sender = await createTestSender(prisma, user);
    const runAt = Date.now() + 1500;
    const { emailIds } = await createCampaignWithEmails(prisma, user, sender.id, [
      { scheduledAt: new Date(runAt) },
      { scheduledAt: new Date(runAt) },
      { scheduledAt: new Date(runAt) },
    ]);
    const { worker, sent } = startWorker();
    const allDone = settled(worker, 3);

    await queues.producers.enqueueEmails(emailIds.map((id) => ({ id, runAt: new Date(runAt) })));
    // Enqueuing the same emails again (e.g. a replay) must not create duplicate jobs.
    await queues.producers.enqueueEmails(emailIds.map((id) => ({ id, runAt: new Date(runAt) })));
    expect(await queues.producers.queues.emailSend.getJobCountByTypes('delayed')).toBe(3);

    await allDone;
    await worker.close();

    const rows = await prisma.email.findMany({ where: { id: { in: emailIds } } });
    expect(rows.map((r) => r.status)).toEqual(['SENT', 'SENT', 'SENT']);
    for (const r of rows) {
      expect(r.sentAt!.getTime()).toBeGreaterThanOrEqual(runAt - 50); // not early
      expect(r.messageId).toBe(`<${r.id}@scheduler.local>`);
    }
    expect(sent).toHaveLength(3);
    expect(new Set(sent).size).toBe(3);
  });

  it('close() waits for an in-flight send to finish (graceful shutdown)', async () => {
    const user = await createTestUser(prisma);
    const sender = await createTestSender(prisma, user);
    const { emailIds } = await createCampaignWithEmails(prisma, user, sender.id, [{}]);
    const { worker } = startWorker({ sendDelayMs: 800 });

    const active = new Promise<void>((resolve) => worker.once('active', () => resolve()));
    await queues.producers.enqueueEmails([{ id: emailIds[0]!, runAt: new Date() }]);
    await active;
    await worker.close(); // must not return before the send completes

    expect((await prisma.email.findUniqueOrThrow({ where: { id: emailIds[0]! } })).status).toBe(
      'SENT',
    );
  });
});
