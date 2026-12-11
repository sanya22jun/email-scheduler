import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildTestApp, fakeGoogle, TEST_WEB_APP_URL } from '../support/app.js';
import { createTestPrisma, createTestUser } from '../support/db.js';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());

const sub = () => `g${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
const cookieValue = (setCookie: string[] | undefined, name: string) =>
  setCookie
    ?.find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0]
    ?.slice(name.length + 1);

/** Starts the flow and returns the agent (holding oauth_state) and the state value. */
async function startLogin() {
  const { app, sessions } = buildTestApp({ prisma });
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/google');
  const state = new URL(res.headers.location as string).searchParams.get('state') ?? '';
  return { agent, state, sessions, app, res };
}

describe('GET /api/auth/google', () => {
  it('redirects to Google with a random state stored in a signed httpOnly cookie', async () => {
    const { res, state } = await startLogin();
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^https:\/\/accounts\.google\.test\/auth\?state=/);
    expect(state.length).toBeGreaterThanOrEqual(40);

    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('oauth_state='),
    );
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\/api\/auth\/google/);
    expect(cookie).toMatch(/Max-Age=600/);
    expect(decodeURIComponent(cookie ?? '')).toContain(`s:${state}.`); // cookie-parser signature
  });
});

describe('GET /api/auth/google/callback', () => {
  it('creates the user, sets the sid cookie and redirects to /scheduled', async () => {
    const { agent, state } = await startLogin();
    const id = sub();
    const res = await agent.get(`/api/auth/google/callback?code=good-${id}&state=${state}`);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${TEST_WEB_APP_URL}/scheduled`);
    const setCookie = res.headers['set-cookie'] as unknown as string[];
    const sid = setCookie.find((c) => c.startsWith('sid='));
    expect(sid).toMatch(/HttpOnly/);
    expect(sid).toMatch(/SameSite=Lax/);
    expect(sid).toMatch(/Path=\//);
    expect(sid).not.toMatch(/Secure/);

    const user = await prisma.user.findUnique({ where: { googleSub: id } });
    expect(user).toMatchObject({ email: `${id}@gmail.test`, name: `User ${id}` });

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toEqual({
      id: user!.id,
      name: `User ${id}`,
      email: `${id}@gmail.test`,
      avatarUrl: null,
    });
  });

  it('updates the profile on a later login instead of creating a second user', async () => {
    const id = sub();
    // Same Google account (sub) logs in twice; its display name and avatar changed in between.
    const logins = [
      { name: 'First Name', picture: null },
      { name: 'Second Name', picture: 'https://lh3.googleusercontent.test/a.png' },
    ];
    for (const profile of logins) {
      const { app } = buildTestApp({ prisma, google: fakeGoogle({ [id]: profile }) });
      const agent = request.agent(app);
      const start = await agent.get('/api/auth/google');
      const state = new URL(start.headers.location as string).searchParams.get('state');
      const res = await agent.get(`/api/auth/google/callback?code=good-${id}&state=${state}`);
      expect(res.headers.location).toBe(`${TEST_WEB_APP_URL}/scheduled`);
    }
    const users = await prisma.user.findMany({ where: { googleSub: id } });
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({
      name: 'Second Name',
      avatarUrl: 'https://lh3.googleusercontent.test/a.png',
    });
  });

  it('rejects a state that does not match the cookie', async () => {
    const { agent } = await startLogin();
    const res = await agent.get(`/api/auth/google/callback?code=good-${sub()}&state=forged`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${TEST_WEB_APP_URL}/login?error=oauth`);
    expect(cookieValue(res.headers['set-cookie'] as unknown as string[], 'sid')).toBeUndefined();
  });

  it('rejects a callback without the state cookie (e.g. a replayed link)', async () => {
    const { state, app } = await startLogin();
    const res = await request(app).get(
      `/api/auth/google/callback?code=good-${sub()}&state=${state}`,
    );
    expect(res.headers.location).toBe(`${TEST_WEB_APP_URL}/login?error=oauth`);
  });

  it('cannot reuse the state: the cookie is cleared after one callback', async () => {
    const { agent, state } = await startLogin();
    await agent.get(`/api/auth/google/callback?code=bad-code&state=${state}`);
    const second = await agent.get(`/api/auth/google/callback?code=good-${sub()}&state=${state}`);
    expect(second.headers.location).toBe(`${TEST_WEB_APP_URL}/login?error=oauth`);
  });

  it('redirects to /login?error=oauth when Google rejects the code', async () => {
    const { agent, state } = await startLogin();
    const res = await agent.get(`/api/auth/google/callback?code=bad-code&state=${state}`);
    expect(res.headers.location).toBe(`${TEST_WEB_APP_URL}/login?error=oauth`);
  });

  it('redirects to /login?error=oauth when the user denies consent', async () => {
    const { agent, state } = await startLogin();
    const res = await agent.get(`/api/auth/google/callback?error=access_denied&state=${state}`);
    expect(res.headers.location).toBe(`${TEST_WEB_APP_URL}/login?error=oauth`);
  });
});

describe('GET /api/auth/me and POST /api/auth/logout', () => {
  it('returns 401 without a session', async () => {
    const { app } = buildTestApp({ prisma });
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 and clears a tampered session cookie (no /login ↔ /scheduled loop)', async () => {
    const { app, sessions } = buildTestApp({ prisma });
    const user = await createTestUser(prisma);
    const token = await sessions.sign(user.id);
    const res = await request(app).get('/api/auth/me').set('Cookie', `sid=${token}x`);
    expect(res.status).toBe(401);
    expect((res.headers['set-cookie'] as unknown as string[])[0]).toMatch(/^sid=;/);
  });

  it('a 401 without any cookie sets no cookie', async () => {
    const { app } = buildTestApp({ prisma });
    const res = await request(app).get('/api/emails/stats');
    expect(res.status).toBe(401);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('returns 401 and clears the cookie when the user no longer exists', async () => {
    const { app, sessions } = buildTestApp({ prisma });
    const token = await sessions.sign('00000000-0000-4000-8000-000000000000');
    const res = await request(app).get('/api/auth/me').set('Cookie', `sid=${token}`);
    expect(res.status).toBe(401);
    expect((res.headers['set-cookie'] as unknown as string[])[0]).toMatch(/^sid=;/);
  });

  it('logout clears the cookie, after which /me is 401', async () => {
    const { agent, state } = await startLogin();
    await agent.get(`/api/auth/google/callback?code=good-${sub()}&state=${state}`);
    expect((await agent.get('/api/auth/me')).status).toBe(200);

    const out = await agent.post('/api/auth/logout');
    expect(out.status).toBe(204);
    const cleared = (out.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('sid='),
    );
    expect(cleared).toMatch(/^sid=;/);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);

    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });
});
