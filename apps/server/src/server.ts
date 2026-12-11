// Entry point: HTTP API (Bull Board is mounted here in Phase 9).
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { createRedis } from './lib/redis.js';
import { registerFatalHandlers, registerShutdown } from './lib/shutdown.js';
import { createEsClient } from './modules/search/esClient.js';
import { createApp } from './http/app.js';

registerFatalHandlers(logger);

const redis = createRedis('client', 'api');
const es = createEsClient(env.ELASTICSEARCH_URL);

const app = createApp({
  logger,
  cookieSecret: env.SESSION_SECRET,
  jsonLimit: env.HTTP_JSON_LIMIT,
  healthTimeoutMs: env.HEALTHCHECK_TIMEOUT_MS,
  healthProbes: {
    db: () => prisma.$queryRaw`SELECT 1`,
    redis: () => redis.ping(),
    elasticsearch: () => es.ping(),
  },
});

// Connect eagerly: Prisma's first query otherwise pays the engine start-up cost.
await prisma.$connect();

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'api listening');
});
server.on('error', (err) => {
  logger.fatal({ err }, 'api failed to start');
  process.exit(1);
});

registerShutdown(logger, env.SHUTDOWN_TIMEOUT_MS, [
  {
    name: 'http',
    run: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeIdleConnections();
      }),
  },
  { name: 'prisma', run: () => prisma.$disconnect() },
  { name: 'redis', run: () => redis.quit() },
  { name: 'elasticsearch', run: () => es.close() },
]);
