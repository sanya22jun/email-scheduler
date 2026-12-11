import { randomBytes } from 'node:crypto';
import type { Client } from '@elastic/elasticsearch';
import type { PrismaClient } from '@prisma/client';
import type { TestAccount } from 'nodemailer';
import { pino } from 'pino';
import { createApp } from '../../src/http/app.js';
import { authRouter } from '../../src/http/routes/auth.js';
import { campaignsRouter } from '../../src/http/routes/campaigns.js';
import { emailsRouter } from '../../src/http/routes/emails.js';
import { searchRouter } from '../../src/http/routes/search.js';
import { slackRouter } from '../../src/http/routes/slack.js';
import type { SlackOAuth } from '../../src/modules/slack/oauth.js';
import { sendersRouter } from '../../src/http/routes/senders.js';
import type { Producers } from '../../src/queues/producers.js';
import { createTestUser } from './db.js';
import { createTestSender } from './fixtures.js';
import { recordingProducers } from './queues.js';
import { createSecretBox } from '../../src/lib/crypto.js';
import type { GoogleAuth, GoogleProfile } from '../../src/modules/auth/google.js';
import { createSessionService } from '../../src/modules/auth/session.js';

export const TEST_WEB_APP_URL = 'http://web.test';
export const TEST_SECRET = 's'.repeat(40);

/** Google stand-in: accepts code "good-<sub>" and returns a profile for that sub. */
export function fakeGoogle(profiles: Record<string, Partial<GoogleProfile>> = {}): GoogleAuth {
  return {
    authUrl: (state) => `https://accounts.google.test/auth?state=${encodeURIComponent(state)}`,
    async exchangeCode(code) {
      if (!code.startsWith('good-')) throw new Error('invalid_grant');
      const sub = code.slice('good-'.length);
      return {
        sub,
        email: `${sub}@gmail.test`,
        name: `User ${sub}`,
        picture: null,
        ...profiles[sub],
      };
    },
  };
}

/** Ethereal stand-in. Records calls; a small delay widens race windows in concurrency tests. */
export function fakeEthereal(delayMs = 50) {
  let calls = 0;
  const createAccount = async (): Promise<TestAccount> => {
    calls += 1;
    const n = calls;
    await new Promise((r) => setTimeout(r, delayMs));
    return {
      user: `acct${n}-${randomBytes(3).toString('hex')}@ethereal.email`,
      pass: `pass-${n}`,
      smtp: { host: 'smtp.ethereal.email', port: 587, secure: false },
      imap: { host: 'imap.ethereal.email', port: 993, secure: true },
      pop3: { host: 'pop3.ethereal.email', port: 995, secure: true },
      web: 'https://ethereal.email',
    };
  };
  return { createAccount, calls: () => calls };
}

export function buildTestApp(opts: {
  prisma: PrismaClient;
  google?: GoogleAuth;
  createAccount?: () => Promise<TestAccount>;
  sendersPerUser?: number;
  producers?: Producers;
  maxPerHourPerSender?: number;
  now?: () => number;
  /** Mounts GET /api/emails/search against this client + alias. */
  search?: { es: Client; index: string };
  /** Mounts the Slack integration routes with this OAuth client. */
  slackOAuth?: SlackOAuth;
}) {
  // TEST_LOG_LEVEL=error pnpm test  → see why a request returned 500.
  const logger = pino({ level: process.env.TEST_LOG_LEVEL ?? 'silent' });
  const producers = opts.producers ?? recordingProducers();
  const sessions = createSessionService({
    secret: TEST_SECRET,
    ttlSeconds: 3600,
    secureCookies: false,
  });
  const secrets = createSecretBox(randomBytes(32).toString('base64'));
  const app = createApp({
    logger,
    cookieSecret: TEST_SECRET,
    jsonLimit: '1mb',
    healthProbes: {},
    healthTimeoutMs: 1000,
    apiRouters: [
      authRouter({
        prisma: opts.prisma,
        google: opts.google ?? fakeGoogle(),
        sessions,
        webAppUrl: TEST_WEB_APP_URL,
        stateTtlSeconds: 600,
        secureCookies: false,
      }),
      sendersRouter({
        sessions,
        provision: {
          prisma: opts.prisma,
          createAccount: opts.createAccount ?? fakeEthereal().createAccount,
          encrypt: secrets.encrypt,
          sendersPerUser: opts.sendersPerUser ?? 2,
          timeoutMs: 10_000,
        },
      }),
      campaignsRouter({
        sessions,
        campaigns: {
          prisma: opts.prisma,
          producers,
          logger,
          maxPerHourPerSender: opts.maxPerHourPerSender ?? 200,
          ...(opts.now ? { now: opts.now } : {}),
        },
      }),
      ...(opts.search ? [searchRouter({ prisma: opts.prisma, sessions, ...opts.search })] : []),
      emailsRouter({ prisma: opts.prisma, sessions }),
      ...(opts.slackOAuth
        ? [
            slackRouter({
              prisma: opts.prisma,
              sessions,
              oauth: opts.slackOAuth,
              encrypt: secrets.encrypt,
              decrypt: secrets.decrypt,
              enqueueSlack: producers.enqueueSlack,
              webAppUrl: TEST_WEB_APP_URL,
            }),
          ]
        : []),
    ],
  });
  return { app, sessions, secrets, producers };
}

/** A signed-in test user with one sender, plus the cookie to act as them. */
export async function signIn(
  prisma: PrismaClient,
  sessions: { sign(userId: string): Promise<string> },
) {
  const user = await createTestUser(prisma);
  const sender = await createTestSender(prisma, user);
  return { user, sender, cookie: `sid=${await sessions.sign(user.id)}` };
}
