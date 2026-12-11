import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createSlackOAuth, SLACK_API } from '../../src/modules/slack/oauth.js';
import { buildTestApp, signIn, TEST_SECRET, TEST_WEB_APP_URL } from '../support/app.js';
import { createTestPrisma, createTestUser } from '../support/db.js';
import { recordingProducers, TEST_REDIS_URL } from '../support/queues.js';

const prisma = createTestPrisma();
const redis = new Redis(TEST_REDIS_URL);
const noncePrefix = `test-${randomBytes(4).toString('hex')}:slack-nonce`;
afterAll(async () => {
  const keys = await redis.keys(`${noncePrefix}:*`);
  if (keys.length) await redis.del(...keys);
  await redis.quit();
  await prisma.$disconnect();
});

const REDIRECT = 'https://tunnel.test/api/integrations/slack/callback';
const WEBHOOK = 'https://hooks.slack.test/services/T1/B1/xyz';

/** Slack Web API stand-in: oauth.v2.access and auth.revoke. */
function fakeSlackApi(opts: { accessOk?: boolean; revokeFails?: boolean } = {}) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `${SLACK_API}/oauth.v2.access`) {
      const body = new URLSearchParams(String(init?.body));
      if (opts.accessOk === false || body.get('code') !== 'good-code') {
        return Response.json({ ok: false, error: 'invalid_code' });
      }
      return Response.json({
        ok: true,
        access_token: 'xoxb-secret-token',
        team: { id: 'T1', name: 'Acme' },
        incoming_webhook: { channel: '#alerts', url: WEBHOOK },
      });
    }
    if (url === `${SLACK_API}/auth.revoke`) {
      if (opts.revokeFails) throw new TypeError('fetch failed');
      return Response.json({ ok: true, revoked: true });
    }
    return new Response('unexpected', { status: 500 });
  });
}

function setup(apiOpts: Parameters<typeof fakeSlackApi>[0] = {}) {
  const fetch = fakeSlackApi(apiOpts);
  const oauth = createSlackOAuth({
    clientId: 'client-123',
    clientSecret: 'shh',
    redirectUri: REDIRECT,
    stateSecret: TEST_SECRET,
    stateTtlSeconds: 600,
    redis,
    timeoutMs: 1000,
    fetch,
    noncePrefix,
  });
  const producers = recordingProducers();
  const built = buildTestApp({ prisma, slackOAuth: oauth, producers });
  return { ...built, fetch, oauth };
}

/** Runs the connect step and returns the state Slack would send back. */
async function startConnect(app: Parameters<typeof request>[0], cookie: string) {
  const res = await request(app).get('/api/integrations/slack/connect').set('Cookie', cookie);
  expect(res.status).toBe(302);
  return {
    location: new URL(res.headers.location!),
    state: new URL(res.headers.location!).searchParams.get('state')!,
  };
}

const integration = (userId: string) => prisma.slackIntegration.findUnique({ where: { userId } });

describe('Slack OAuth', () => {
  it('connect requires a session and redirects to Slack with the incoming-webhook scope', async () => {
    const { app, sessions } = setup();
    expect((await request(app).get('/api/integrations/slack/connect')).status).toBe(401);

    const { cookie } = await signIn(prisma, sessions);
    const { location, state } = await startConnect(app, cookie);
    expect(`${location.origin}${location.pathname}`).toBe('https://slack.com/oauth/v2/authorize');
    expect(location.searchParams.get('client_id')).toBe('client-123');
    expect(location.searchParams.get('scope')).toBe('incoming-webhook');
    expect(location.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(state.split('.')).toHaveLength(3); // a JWT
  });

  it('callback (no session) identifies the user from the state and stores encrypted secrets', async () => {
    const { app, sessions, secrets } = setup();
    const { cookie, user } = await signIn(prisma, sessions);
    const { state } = await startConnect(app, cookie);

    const res = await request(app)
      .get('/api/integrations/slack/callback')
      .query({ code: 'good-code', state });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${TEST_WEB_APP_URL}/scheduled?slack=connected`);

    const row = (await integration(user.id))!;
    expect(row).toMatchObject({
      teamId: 'T1',
      teamName: 'Acme',
      channelName: '#alerts',
      active: true,
    });
    expect(row.webhookUrlEnc).not.toContain('hooks.slack');
    expect(secrets.decrypt(row.webhookUrlEnc)).toBe(WEBHOOK);
    expect(secrets.decrypt(row.accessTokenEnc)).toBe('xoxb-secret-token');

    const status = await request(app).get('/api/integrations/slack/status').set('Cookie', cookie);
    expect(status.body).toEqual({
      connected: true,
      teamName: 'Acme',
      channelName: '#alerts',
      active: true,
    });
  });

  it('a state can be used only once', async () => {
    const { app, sessions } = setup();
    const { cookie, user } = await signIn(prisma, sessions);
    const { state } = await startConnect(app, cookie);
    await request(app).get('/api/integrations/slack/callback').query({ code: 'good-code', state });
    await prisma.slackIntegration.delete({ where: { userId: user.id } });

    const replay = await request(app)
      .get('/api/integrations/slack/callback')
      .query({ code: 'good-code', state });
    expect(replay.headers.location).toBe(`${TEST_WEB_APP_URL}/scheduled?slack=error`);
    expect(await integration(user.id)).toBeNull();
  });

  it('rejects a forged or foreign state', async () => {
    const { app, oauth } = setup();
    const user = await createTestUser(prisma);
    const real = new URL(await oauth.authorizeUrl(user.id)).searchParams.get('state')!;
    const [h, p] = real.split('.');
    const forged = `${h}.${p}.${'A'.repeat(43)}`;
    for (const state of [forged, 'not-a-jwt']) {
      const res = await request(app)
        .get('/api/integrations/slack/callback')
        .query({ code: 'good-code', state });
      expect(res.headers.location).toBe(`${TEST_WEB_APP_URL}/scheduled?slack=error`);
    }
    expect(await integration(user.id)).toBeNull();
  });

  it('user cancels on Slack (error=access_denied) or the code exchange fails → ?slack=error', async () => {
    const { app, sessions } = setup({ accessOk: false });
    const { cookie, user } = await signIn(prisma, sessions);
    const denied = await request(app)
      .get('/api/integrations/slack/callback')
      .query({ error: 'access_denied', state: (await startConnect(app, cookie)).state });
    expect(denied.headers.location).toBe(`${TEST_WEB_APP_URL}/scheduled?slack=error`);

    const bad = await request(app)
      .get('/api/integrations/slack/callback')
      .query({ code: 'good-code', state: (await startConnect(app, cookie)).state });
    expect(bad.headers.location).toBe(`${TEST_WEB_APP_URL}/scheduled?slack=error`);
    expect(await integration(user.id)).toBeNull();
  });

  it('reconnecting replaces the integration and re-activates it', async () => {
    const { app, sessions } = setup();
    const { cookie, user } = await signIn(prisma, sessions);
    await request(app)
      .get('/api/integrations/slack/callback')
      .query({ code: 'good-code', state: (await startConnect(app, cookie)).state });
    await prisma.slackIntegration.update({ where: { userId: user.id }, data: { active: false } });
    await request(app)
      .get('/api/integrations/slack/callback')
      .query({ code: 'good-code', state: (await startConnect(app, cookie)).state });
    expect((await integration(user.id))!.active).toBe(true);
    expect(await prisma.slackIntegration.count({ where: { userId: user.id } })).toBe(1);
  });
});

describe('Slack integration endpoints', () => {
  async function connectedUser(s: ReturnType<typeof setup>) {
    const who = await signIn(prisma, s.sessions);
    const { state } = await startConnect(s.app, who.cookie);
    await request(s.app)
      .get('/api/integrations/slack/callback')
      .query({ code: 'good-code', state });
    return who;
  }

  it('status when not connected', async () => {
    const { app, sessions } = setup();
    const { cookie } = await signIn(prisma, sessions);
    const res = await request(app).get('/api/integrations/slack/status').set('Cookie', cookie);
    expect(res.body).toEqual({ connected: false });
  });

  it('POST test enqueues a TEST message; 409 when not connected or inactive', async () => {
    const s = setup();
    const { cookie: lonely } = await signIn(prisma, s.sessions);
    const none = await request(s.app).post('/api/integrations/slack/test').set('Cookie', lonely);
    expect(none.status).toBe(409);
    expect(none.body.error.code).toBe('SLACK_NOT_CONNECTED');

    const { cookie, user } = await connectedUser(s);
    const ok = await request(s.app).post('/api/integrations/slack/test').set('Cookie', cookie);
    expect(ok.status).toBe(202);
    const calls = (s.producers as ReturnType<typeof recordingProducers>).calls.filter(
      (c) => c.method === 'enqueueSlack',
    );
    expect(calls.at(-1)!.args[0]).toEqual({ userId: user.id, kind: 'TEST', payload: {} });

    await prisma.slackIntegration.update({ where: { userId: user.id }, data: { active: false } });
    const inactive = await request(s.app)
      .post('/api/integrations/slack/test')
      .set('Cookie', cookie);
    expect(inactive.body.error.code).toBe('SLACK_INACTIVE');
  });

  it('DELETE revokes the token (best effort) and removes the integration', async () => {
    const s = setup();
    const { cookie, user } = await connectedUser(s);
    const res = await request(s.app).delete('/api/integrations/slack').set('Cookie', cookie);
    expect(res.status).toBe(204);
    const revoke = s.fetch.mock.calls.find(([url]) => url === `${SLACK_API}/auth.revoke`)!;
    expect(new Headers(revoke[1]!.headers).get('authorization')).toBe('Bearer xoxb-secret-token');
    expect(await integration(user.id)).toBeNull();
  });

  it('DELETE still removes the integration when auth.revoke fails', async () => {
    const s = setup({ revokeFails: true });
    const { cookie, user } = await connectedUser(s);
    expect(
      (await request(s.app).delete('/api/integrations/slack').set('Cookie', cookie)).status,
    ).toBe(204);
    expect(await integration(user.id)).toBeNull();
  });
});
