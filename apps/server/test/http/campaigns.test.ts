import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildTestApp, signIn } from '../support/app.js';
import { createTestPrisma, createTestUser } from '../support/db.js';
import { createTestSender } from '../support/fixtures.js';
import { createTestQueues } from '../support/queues.js';

const prisma = createTestPrisma();
const queues = createTestQueues();
const fixedNow = Date.UTC(2030, 0, 1, 12, 0, 0); // far future, so jobs stay delayed
const { app, sessions } = buildTestApp({
  prisma,
  producers: queues.producers,
  maxPerHourPerSender: 200,
  now: () => fixedNow,
});

beforeAll(() => queues.connection.ping());
afterAll(async () => {
  await queues.cleanup();
  await prisma.$disconnect();
});

const body = (senderId: string, overrides: Record<string, unknown> = {}) => ({
  senderId,
  subject: 'Quarterly update',
  bodyHtml: '<p>Hello <script>x()</script><strong>team</strong></p>',
  delaySeconds: 5,
  hourlyLimit: 50,
  recipients: ['a@example.com', 'b@example.com', 'c@example.com'],
  ...overrides,
});

const post = (cookie: string, payload: object, key: string | null = randomUUID()) => {
  const req = request(app).post('/api/campaigns').set('Cookie', cookie);
  if (key !== null) req.set('Idempotency-Key', key);
  return req.send(payload);
};

describe('POST /api/campaigns', () => {
  it('creates the campaign, one row per recipient, and one delayed job per email', async () => {
    const { user, sender, cookie } = await signIn(prisma, sessions);
    const res = await post(cookie, body(sender.id));

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      campaignId: expect.any(String),
      recipientCount: 3,
      firstSendAt: new Date(fixedNow).toISOString(),
      lastPlannedAt: new Date(fixedNow + 10_000).toISOString(),
      warnings: [],
      skipped: { invalid: 0, duplicate: 0 },
    });

    const campaign = await prisma.campaign.findUniqueOrThrow({
      where: { id: res.body.campaignId },
    });
    expect(campaign).toMatchObject({
      userId: user.id,
      delayMs: 5000,
      hourlyLimit: 50,
      recipientCount: 3,
    });
    expect(campaign.bodyHtml).toBe('<p>Hello <strong>team</strong></p>'); // sanitized

    const emails = await prisma.email.findMany({
      where: { campaignId: campaign.id },
      orderBy: { seq: 'asc' },
    });
    expect(emails.map((e) => [e.toAddress, e.status, e.scheduledAt.getTime() - fixedNow])).toEqual([
      ['a@example.com', 'SCHEDULED', 0],
      ['b@example.com', 'SCHEDULED', 5000],
      ['c@example.com', 'SCHEDULED', 10_000],
    ]);

    for (const email of emails) {
      const job = await queues.producers.queues.emailSend.getJob(email.id);
      expect(job, `job for ${email.toAddress}`).toBeDefined();
      expect(await job!.getState()).toBe('delayed');
      expect(job!.data).toEqual({ emailId: email.id });
      expect(job!.opts.attempts).toBe(3);
      // delay is relative to the (fixed) planning clock.
      expect(job!.timestamp + job!.opts.delay!).toBeGreaterThanOrEqual(
        email.scheduledAt.getTime() - 1000,
      );
    }

    const indexJob = await queues.producers.queues.searchIndex.getJob(
      `idx-campaign-${campaign.id}`,
    );
    expect(indexJob?.data).toEqual({ kind: 'CAMPAIGN', campaignId: campaign.id });
  });

  it('normalises, dedupes and reports skipped recipients', async () => {
    const { sender, cookie } = await signIn(prisma, sessions);
    const res = await post(
      cookie,
      body(sender.id, { recipients: [' A@Example.com', 'a@example.com', 'nope', 'b@example.com'] }),
    );
    expect(res.status).toBe(201);
    expect(res.body.recipientCount).toBe(2);
    expect(res.body.skipped).toEqual({ invalid: 1, duplicate: 1 });
    expect(res.body.warnings).toEqual([
      '1 invalid address(es) skipped',
      '1 duplicate address(es) removed',
    ]);
  });

  it('rejects a list with no valid address', async () => {
    const { sender, cookie } = await signIn(prisma, sessions);
    const res = await post(cookie, body(sender.id, { recipients: ['nope', 'also nope'] }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NO_VALID_RECIPIENTS');
  });

  it('clamps the hourly limit to the per-sender cap with a warning', async () => {
    const { sender, cookie } = await signIn(prisma, sessions);
    const res = await post(cookie, body(sender.id, { hourlyLimit: 5000 }));
    expect(res.status).toBe(201);
    expect(res.body.warnings).toEqual([
      'Hourly limit lowered from 5000 to 200 (per-sender maximum)',
    ]);
    const campaign = await prisma.campaign.findUniqueOrThrow({
      where: { id: res.body.campaignId },
    });
    expect(campaign.hourlyLimit).toBe(200);
  });

  it("refuses another user's sender", async () => {
    const { cookie } = await signIn(prisma, sessions);
    const otherSender = await createTestSender(prisma, await createTestUser(prisma));
    const res = await post(cookie, body(otherSender.id));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SENDER_NOT_FOUND');
  });

  it('requires the Idempotency-Key header and validates it', async () => {
    const { sender, cookie } = await signIn(prisma, sessions);
    expect((await post(cookie, body(sender.id), null)).status).toBe(400);
    const bad = await post(cookie, body(sender.id), 'has spaces!');
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/Idempotency-Key/);
  });

  it('validates the body with the shared schema', async () => {
    const { sender, cookie } = await signIn(prisma, sessions);
    const res = await post(cookie, body(sender.id, { delaySeconds: 99999, subject: '' }));
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'delaySeconds',
      'subject',
    ]);
  });

  it('requires a session', async () => {
    const res = await request(app).post('/api/campaigns').set('Idempotency-Key', 'k').send({});
    expect(res.status).toBe(401);
  });
});

describe('Idempotency-Key', () => {
  it('the same key twice → one campaign; the replay answers 200 with the same campaign', async () => {
    const { user, sender, cookie } = await signIn(prisma, sessions);
    const key = randomUUID();
    const first = await post(cookie, body(sender.id), key);
    const second = await post(cookie, body(sender.id, { subject: 'changed' }), key);

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.campaignId).toBe(first.body.campaignId);
    expect(second.body.firstSendAt).toBe(first.body.firstSendAt);
    expect(second.body.lastPlannedAt).toBe(first.body.lastPlannedAt);
    expect(await prisma.campaign.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.email.count({ where: { userId: user.id } })).toBe(3);
  });

  it('concurrent requests with the same key create exactly one campaign', async () => {
    const { user, sender, cookie } = await signIn(prisma, sessions);
    const key = randomUUID();
    const responses = await Promise.all(
      Array.from({ length: 4 }, () => post(cookie, body(sender.id), key)),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 200, 201]);
    expect(new Set(responses.map((r) => r.body.campaignId)).size).toBe(1);
    expect(await prisma.campaign.count({ where: { userId: user.id } })).toBe(1);
  });

  it('a replay re-enqueues jobs that were lost after the commit', async () => {
    const { sender, cookie } = await signIn(prisma, sessions);
    const key = randomUUID();
    const first = await post(cookie, body(sender.id), key);
    const emails = await prisma.email.findMany({ where: { campaignId: first.body.campaignId } });

    // Simulate a crash between commit and enqueue for two of the emails.
    await queues.producers.queues.emailSend.remove(emails[0]!.id);
    await queues.producers.queues.emailSend.remove(emails[1]!.id);
    expect(await queues.producers.queues.emailSend.getJob(emails[0]!.id)).toBeUndefined();

    const replay = await post(cookie, body(sender.id), key);
    expect(replay.status).toBe(200);
    for (const e of emails) {
      expect(await queues.producers.queues.emailSend.getJob(e.id)).toBeDefined();
    }
  });

  it('keys are scoped per user', async () => {
    const a = await signIn(prisma, sessions);
    const b = await signIn(prisma, sessions);
    const key = randomUUID();
    const resA = await post(a.cookie, body(a.sender.id), key);
    const resB = await post(b.cookie, body(b.sender.id), key);
    expect([resA.status, resB.status]).toEqual([201, 201]);
    expect(resA.body.campaignId).not.toBe(resB.body.campaignId);
  });
});

describe('performance', () => {
  it('schedules 1000 recipients quickly', async () => {
    const { sender, cookie } = await signIn(prisma, sessions);
    const recipients = Array.from({ length: 1000 }, (_, i) => `lead${i}@example.com`);
    const started = performance.now();
    const res = await post(cookie, body(sender.id, { recipients, delaySeconds: 0 }));
    const elapsed = performance.now() - started;

    expect(res.status).toBe(201);
    expect(res.body.recipientCount).toBe(1000);
    expect(
      await queues.producers.queues.emailSend.getJobCountByTypes('delayed'),
    ).toBeGreaterThanOrEqual(1000);
    // The plan's bar is < 1 s against the real server; allow slack for a cold test process.
    expect(elapsed).toBeLessThan(3000);
  });

  it('the 5000-recipient maximum spans several insert and enqueue batches without gaps', async () => {
    const { sender, cookie } = await signIn(prisma, sessions);
    const recipients = Array.from({ length: 5000 }, (_, i) => `max${i}@example.com`);
    const res = await post(cookie, body(sender.id, { recipients, delaySeconds: 1 }));
    expect(res.status).toBe(201);

    const rows = await prisma.email.findMany({
      where: { campaignId: res.body.campaignId },
      orderBy: { seq: 'asc' },
      select: { id: true, seq: true, toAddress: true, plannedAt: true },
    });
    expect(rows).toHaveLength(5000);
    // seq 0..4999 in order, recipients in upload order, 1 s apart across batch boundaries.
    expect(rows.every((r, i) => r.seq === i && r.toAddress === `max${i}@example.com`)).toBe(true);
    for (const i of [999, 1000, 4999]) {
      expect(rows[i]!.plannedAt.getTime() - rows[i - 1]!.plannedAt.getTime()).toBe(1000);
    }

    const jobs = await queues.producers.queues.emailSend.getJobs(['delayed', 'waiting']);
    const mine = new Set(rows.map((r) => r.id));
    expect(jobs.filter((j) => mine.has(j.id!))).toHaveLength(5000);
  }, 60_000);
});
