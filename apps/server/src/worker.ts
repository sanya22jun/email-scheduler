// Entry point: BullMQ workers (+ one-shot boot reconciliation in Phase 8).
import { Worker } from 'bullmq';
import { env } from './config/env.js';
import { createSecretBox } from './lib/crypto.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { registerFatalHandlers, registerShutdown } from './lib/shutdown.js';
import { createSendEmailProcessor } from './modules/delivery/sendEmail.processor.js';
import { createStateMachine } from './modules/delivery/stateMachine.js';
import { createTransportCache } from './modules/senders/transport.js';
import { queueConnection, workerConnection } from './queues/connection.js';
import { QUEUE, type EmailSendJobData } from './queues/names.js';
import { createProducers, queuePolicyFromEnv } from './queues/producers.js';

registerFatalHandlers(logger);

const queueRedis = queueConnection();
const sendRedis = workerConnection('email-send-worker');
const producers = createProducers({ connection: queueRedis, policy: queuePolicyFromEnv(env) });
const transports = createTransportCache({
  dryRun: env.SMTP_DRY_RUN,
  maxConnections: env.SMTP_POOL_MAX_CONNECTIONS,
  decrypt: createSecretBox(env.APP_ENCRYPTION_KEY).decrypt,
});

const processSendEmail = createSendEmailProcessor({
  prisma,
  states: createStateMachine(prisma),
  transports,
  enqueueIndexEmail: producers.enqueueIndexEmail,
  logger,
});

await prisma.$connect();

const sendWorker = new Worker<EmailSendJobData>(QUEUE.emailSend, processSendEmail, {
  connection: sendRedis,
  concurrency: env.WORKER_CONCURRENCY,
});
sendWorker.on('failed', (job, err) =>
  logger.warn(
    { jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message },
    'email-send job failed',
  ),
);
sendWorker.on('error', (err) => logger.error({ err }, 'email-send worker error'));

logger.info(
  {
    concurrency: env.WORKER_CONCURRENCY,
    smtpDryRun: env.SMTP_DRY_RUN,
    attempts: env.SEND_MAX_ATTEMPTS,
  },
  'worker ready',
);

registerShutdown(logger, env.SHUTDOWN_TIMEOUT_MS, [
  // close() stops taking new jobs and waits for active ones to finish.
  { name: 'email-send worker', run: () => sendWorker.close() },
  { name: 'smtp transports', run: async () => transports.closeAll() },
  { name: 'queues', run: () => producers.close() },
  { name: 'prisma', run: () => prisma.$disconnect() },
  { name: 'redis', run: () => Promise.all([sendRedis.quit(), queueRedis.quit()]) },
]);
