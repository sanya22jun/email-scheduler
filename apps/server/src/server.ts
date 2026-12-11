// Entry point: HTTP API + Bull Board.
// First import: turns off nodemailer's test-account cache before nodemailer loads.
import './lib/etherealNoCache.js';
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
import { createSlackOAuth } from './modules/slack/oauth.js';
import { createApp } from './http/app.js';
import { basicAuth } from './http/middleware/basicAuth.js';
import { authRouter } from './http/routes/auth.js';
import { campaignsRouter } from './http/routes/campaigns.js';
import { emailsRouter } from './http/routes/emails.js';
import { searchRouter } from './http/routes/search.js';
import { slackRouter } from './http/routes/slack.js';
import { sendersRouter } from './http/routes/senders.js';
import { BOARD_PATH, createBoardRouter } from './queues/board.js';
import { queueConnection } from './queues/connection.js';
import { createProducers, queuePolicyFromEnv } from './queues/producers.js';

registerFatalHandlers(logger);

const secureCookies = env.NODE_ENV === 'production';
const redis = createRedis('client', 'api');
const queueRedis = queueConnection();
const producers = createProducers({ connection: queueRedis, policy: queuePolicyFromEnv(env) });
const es = createEsClient(env.ELASTICSEARCH_URL, env.ES_REQUEST_TIMEOUT_MS);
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

const slackOAuth = createSlackOAuth({
  clientId: env.SLACK_CLIENT_ID,
  clientSecret: env.SLACK_CLIENT_SECRET,
  redirectUri: env.SLACK_REDIRECT_URI,
  stateSecret: env.SESSION_SECRET,
  stateTtlSeconds: env.OAUTH_STATE_TTL_SECONDS,
  redis,
  timeoutMs: env.SLACK_API_TIMEOUT_MS,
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
    // Before emailsRouter: /emails/:id would otherwise match /emails/search.
    searchRouter({ prisma, es, index: env.ES_INDEX, sessions }),
    emailsRouter({ prisma, sessions }),
    slackRouter({
      prisma,
      sessions,
      oauth: slackOAuth,
      encrypt: secrets.encrypt,
      decrypt: secrets.decrypt,
      enqueueSlack: producers.enqueueSlack,
      webAppUrl: env.WEB_APP_URL,
    }),
  ],
  mounts: [
    {
      path: BOARD_PATH,
      handlers: [
        basicAuth({ user: env.BULL_BOARD_USER, pass: env.BULL_BOARD_PASS, realm: 'Bull Board' }),
        createBoardRouter(Object.values(producers.queues)),
      ],
    },
  ],
});

// Connect eagerly: Prisma's first query otherwise pays the engine start-up cost.
await prisma.$connect();

const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV, bullBoard: `http://localhost:${env.PORT}${BOARD_PATH}` },
    'api listening',
  );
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
