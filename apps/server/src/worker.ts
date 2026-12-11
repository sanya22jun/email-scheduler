// Entry point: BullMQ workers + one-shot boot reconciliation (added from Phase 6 on).
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { createRedis } from './lib/redis.js';
import { registerFatalHandlers, registerShutdown } from './lib/shutdown.js';

registerFatalHandlers(logger);

const redis = createRedis('worker', 'worker');

async function boot(): Promise<void> {
  await prisma.$connect();
  await redis.ping();
  logger.info(
    { concurrency: env.WORKER_CONCURRENCY, rateWindowMs: env.RATE_WINDOW_MS },
    'worker ready (no processors registered yet)',
  );
}

registerShutdown(logger, env.SHUTDOWN_TIMEOUT_MS, [
  { name: 'prisma', run: () => prisma.$disconnect() },
  { name: 'redis', run: () => redis.quit() },
]);

boot().catch((err: unknown) => {
  logger.fatal({ err }, 'worker failed to boot');
  process.exit(1);
});
