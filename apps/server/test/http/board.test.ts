import { pino } from 'pino';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/http/app.js';
import { basicAuth, parseBasicAuth } from '../../src/http/middleware/basicAuth.js';
import { BOARD_PATH, createBoardRouter } from '../../src/queues/board.js';
import { createTestQueues } from '../support/queues.js';

const queues = createTestQueues();
afterAll(() => queues.cleanup());

const USER = 'admin';
const PASS = 'correct-horse-battery';

const app = createApp({
  logger: pino({ level: 'silent' }),
  cookieSecret: 'x'.repeat(32),
  jsonLimit: '100kb',
  healthTimeoutMs: 1000,
  healthProbes: { db: async () => 1, redis: async () => 'PONG', elasticsearch: async () => true },
  mounts: [
    {
      path: BOARD_PATH,
      handlers: [
        basicAuth({ user: USER, pass: PASS, realm: 'Bull Board' }),
        createBoardRouter(Object.values(queues.producers.queues)),
      ],
    },
  ],
});

const basic = (user: string, pass: string) =>
  `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;

describe('Bull Board behind basic auth', () => {
  it('asks for credentials when none are sent', async () => {
    const res = await request(app).get(BOARD_PATH);
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe('Basic realm="Bull Board", charset="UTF-8"');
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a wrong password, a wrong user and a malformed header', async () => {
    for (const header of [basic(USER, 'nope'), basic('root', PASS), 'Basic !!!', 'Bearer abc']) {
      const res = await request(app).get(BOARD_PATH).set('Authorization', header);
      expect(res.status).toBe(401);
    }
  });

  it('protects the board API too, not just the page', async () => {
    expect((await request(app).get(`${BOARD_PATH}/api/queues`)).status).toBe(401);
  });

  it('serves the UI with the right credentials', async () => {
    const res = await request(app).get(BOARD_PATH).set('Authorization', basic(USER, PASS));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain(BOARD_PATH);
  });

  it('lists all three queues and shows delayed jobs', async () => {
    await queues.producers.enqueueEmails([
      { id: 'board-a', runAt: new Date(Date.now() + 3_600_000) },
      { id: 'board-b', runAt: new Date(Date.now() + 3_600_000) },
    ]);
    const res = await request(app)
      .get(`${BOARD_PATH}/api/queues`)
      .query({ activeQueue: 'email-send', status: 'delayed', page: 1 })
      .set('Authorization', basic(USER, PASS));
    expect(res.status).toBe(200);
    const byName = Object.fromEntries(
      (
        res.body.queues as {
          name: string;
          counts: Record<string, number>;
          jobs: { id: string }[];
        }[]
      ).map((q) => [q.name, q]),
    );
    expect(Object.keys(byName).sort()).toEqual(['email-send', 'search-index', 'slack-notify']);
    expect(byName['email-send']!.counts.delayed).toBe(2);
    expect(byName['email-send']!.jobs.map((j) => j.id).sort()).toEqual(['board-a', 'board-b']);
  });
});

describe('parseBasicAuth', () => {
  it('splits on the first colon only (passwords may contain colons)', () => {
    expect(parseBasicAuth(basic('u', 'p:a:ss'))).toEqual({ user: 'u', pass: 'p:a:ss' });
  });
  it('returns null for missing or non-basic headers', () => {
    expect(parseBasicAuth(undefined)).toBeNull();
    expect(parseBasicAuth('Bearer x')).toBeNull();
    expect(parseBasicAuth(`Basic ${Buffer.from('nocolon').toString('base64')}`)).toBeNull();
  });
});
