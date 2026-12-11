// Entry point: HTTP API (Bull Board is mounted here in Phase 9).
import nodemailer from 'nodemailer';
import { env } from './config/env.js';
import { createSecretBox } from './lib/crypto.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { createRedis } from './lib/redis.js';
import { registerFatalHandlers, registerShutdown } from './lib/shutdown.js';
import { createGoogleAuth } from './modules/auth/google.js';
import { createSessionService } from './modules/auth/session.js';
import { createEsClient } from './modules/search/esClient.js';
import { createApp } from './http/app.js';
import { authRouter } from './http/routes/auth.js';
import { campaignsRouter } from './http/routes/campaigns.js';
import { emailsRouter } from './http/routes/emails.js';
import { sendersRouter } from './http/routes/senders.js';
import { queueConnection } from './queues/connection.js';
import { createProducers, queuePolicyFromEnv } from './queues/producers.js';

registerFatalHandlers(logger);

const secureCookies = env.NODE_ENV === 'production';
const redis = createRedis('client', 'api');
const queueRedis = queueConnection();
const producers = createProducers({ connection: queueRedis, policy: queuePolicyFromEnv(env) });
const es = createEsClient(env.ELASTICSEARCH_URL);
const secrets = createSecretBox(env.APP_ENCRYPTION_KEY);
const sessions = createSessionService({
  secret: env.SESSION_SECRET,
  ttlSeconds: env.SESSION_TTL_SECONDS,
  secureCookies,
});
const google = createGoogleAuth({
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
  redirectUri: env.GOOGLE_REDIRECT_URI,
});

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
  apiRouters: [
    authRouter({
      prisma,
      google,
      sessions,
      webAppUrl: env.WEB_APP_URL,
      stateTtlSeconds: env.OAUTH_STATE_TTL_SECONDS,
      secureCookies,
    }),
    sendersRouter({
      sessions,
      provision: {
        prisma,
        createAccount: () => nodemailer.createTestAccount(),
        encrypt: secrets.encrypt,
        sendersPerUser: env.SENDERS_PER_USER,
        timeoutMs: env.PROVISION_TIMEOUT_MS,
      },
    }),
    campaignsRouter({
      sessions,
      campaigns: {
        prisma,
        producers,
        logger,
        maxPerHourPerSender: env.MAX_EMAILS_PER_HOUR_PER_SENDER,
      },
    }),
    emailsRouter({ prisma, sessions }),
  ],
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
  { name: 'queues', run: () => producers.close() },
  { name: 'prisma', run: () => prisma.$disconnect() },
  { name: 'redis', run: () => Promise.all([redis.quit(), queueRedis.quit()]) },
  { name: 'elasticsearch', run: () => es.close() },
]);
