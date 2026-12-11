// Entry point: BullMQ workers + one-shot boot reconciliation.
import { Worker } from 'bullmq';
import { env } from './config/env.js';
import { createSecretBox } from './lib/crypto.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { registerFatalHandlers, registerShutdown } from './lib/shutdown.js';
import { createSendEmailProcessor } from './modules/delivery/sendEmail.processor.js';
import { createStateMachine } from './modules/delivery/stateMachine.js';
import { reconcile } from './modules/recovery/reconcile.js';
import { createTransportCache } from './modules/senders/transport.js';
import { createNotifierProcessor } from './modules/slack/notifier.processor.js';
import { createEsClient, ensureIndex } from './modules/search/esClient.js';
import { createIndexerProcessor } from './modules/search/indexer.processor.js';
import { createThrottle } from './modules/throttle/reserveSlot.js';
import { queueConnection, workerConnection } from './queues/connection.js';
import {
  QUEUE,
  type EmailSendJobData,
  type SearchIndexJobData,
  type SlackNotifyJobData,
} from './queues/names.js';
import { createProducers, queuePolicyFromEnv } from './queues/producers.js';

registerFatalHandlers(logger);

const queueRedis = queueConnection();
const sendRedis = workerConnection('email-send-worker');
const indexRedis = workerConnection('search-index-worker');
const slackRedis = workerConnection('slack-notify-worker');
const es = createEsClient(env.ELASTICSEARCH_URL, env.ES_REQUEST_TIMEOUT_MS);
const producers = createProducers({ connection: queueRedis, policy: queuePolicyFromEnv(env) });
const states = createStateMachine(prisma);
const secrets = createSecretBox(env.APP_ENCRYPTION_KEY);
const transports = createTransportCache({
  dryRun: env.SMTP_DRY_RUN,
  maxConnections: env.SMTP_POOL_MAX_CONNECTIONS,
  decrypt: secrets.decrypt,
});
const throttle = createThrottle(queueRedis, {
  senderGapMs: env.MIN_SEND_GAP_MS,
  senderMax: env.MAX_EMAILS_PER_HOUR_PER_SENDER,
  globalMax: env.MAX_EMAILS_PER_HOUR_GLOBAL,
  windowMs: env.RATE_WINDOW_MS,
});

const processSendEmail = createSendEmailProcessor({
  prisma,
  states,
  transports,
  throttle,
  enqueueIndexEmail: producers.enqueueIndexEmail,
  enqueueSlack: producers.enqueueSlack,
  logger,
});

await prisma.$connect();

// Create the search index + alias if missing (plan §8). ES being down must not stop sending:
// the indexer retries this before its first write.
try {
  await ensureIndex(es, env.ES_INDEX, logger);
} catch (err) {
  logger.warn(
    { err: (err as Error).message },
    'elasticsearch unavailable at boot; indexing will retry',
  );
}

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

const indexWorker = new Worker<SearchIndexJobData>(
  QUEUE.searchIndex,
  createIndexerProcessor({
    prisma,
    es,
    index: env.ES_INDEX,
    bulkSize: env.INDEX_BULK_SIZE,
    logger,
  }),
  { connection: indexRedis, concurrency: env.INDEX_CONCURRENCY },
);
indexWorker.on('failed', (job, err) =>
  logger.warn(
    { jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message },
    'search-index job failed',
  ),
);
indexWorker.on('error', (err) => logger.error({ err }, 'search-index worker error'));

const slackWorker = new Worker<SlackNotifyJobData>(
  QUEUE.slackNotify,
  createNotifierProcessor({
    prisma,
    decrypt: secrets.decrypt,
    logger,
    timeoutMs: env.SLACK_API_TIMEOUT_MS,
  }),
  { connection: slackRedis, concurrency: env.SLACK_NOTIFY_CONCURRENCY },
);
slackWorker.on('failed', (job, err) =>
  logger.warn(
    { jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message },
    'slack-notify job failed',
  ),
);
slackWorker.on('error', (err) => logger.error({ err }, 'slack-notify worker error'));

logger.info(
  {
    concurrency: env.WORKER_CONCURRENCY,
    smtpDryRun: env.SMTP_DRY_RUN,
    attempts: env.SEND_MAX_ATTEMPTS,
    minGapMs: env.MIN_SEND_GAP_MS,
    perSenderCap: env.MAX_EMAILS_PER_HOUR_PER_SENDER,
    globalCap: env.MAX_EMAILS_PER_HOUR_GLOBAL,
    rateWindowMs: env.RATE_WINDOW_MS,
    indexConcurrency: env.INDEX_CONCURRENCY,
    esIndex: env.ES_INDEX,
  },
  'worker ready',
);

registerShutdown(logger, env.SHUTDOWN_TIMEOUT_MS, [
  // close() stops taking new jobs and waits for active ones to finish.
  {
    name: 'workers',
    run: () => Promise.all([sendWorker.close(), indexWorker.close(), slackWorker.close()]),
  },
  { name: 'smtp transports', run: async () => transports.closeAll() },
  { name: 'queues', run: () => producers.close() },
  { name: 'prisma', run: () => prisma.$disconnect() },
  {
    name: 'redis',
    run: () =>
      Promise.all([sendRedis.quit(), indexRedis.quit(), slackRedis.quit(), queueRedis.quit()]),
  },
  { name: 'elasticsearch', run: () => es.close() },
]);

// Once per process start (plan §6.4): make Redis agree with Postgres. Not a loop, not a poller.
try {
  await reconcile({
    prisma,
    redis: queueRedis,
    queue: producers.queues.emailSend,
    enqueueEmails: producers.enqueueEmails,
    states,
    logger,
    lockMs: env.RECONCILE_LOCK_MS,
  });
} catch (err) {
  // Workers keep running; a failed reconcile is retried on the next start.
  logger.error({ err }, 'boot reconciliation failed');
}
