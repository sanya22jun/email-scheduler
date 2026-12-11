import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildTestApp, signIn } from '../support/app.js';
import { createTestPrisma } from '../support/db.js';
import { createCampaignWithEmails } from '../support/fixtures.js';

const prisma = createTestPrisma();
const { app, sessions } = buildTestApp({ prisma });
afterAll(() => prisma.$disconnect());

const t0 = Date.UTC(2030, 5, 1, 10, 0, 0);
const at = (seconds: number) => new Date(t0 + seconds * 1000);

async function getAll(cookie: string, query: string, limit: number) {
  const ids: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const url: string = `/api/emails?${query}&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`;
    const res = await request(app).get(url).set('Cookie', cookie);
    expect(res.status).toBe(200);
    ids.push(...res.body.items.map((i: { id: string }) => i.id));
    cursor = res.body.nextCursor;
    pages += 1;
  } while (cursor && pages < 50);
  return { ids, pages };
}

describe('GET /api/emails', () => {
  it('scheduled tab: SCHEDULED + SENDING, scheduledAt ascending, keyset pages without gaps or repeats', async () => {
    const { user, sender, cookie } = await signIn(prisma, sessions);
    // Several rows share a timestamp to exercise the id tiebreaker.
    const fixtures = Array.from({ length: 30 }, (_, i) => ({
      scheduledAt: at(Math.floor(i / 3)),
      status: (i % 7 === 0 ? 'SENDING' : 'SCHEDULED') as 'SENDING' | 'SCHEDULED',
    }));
    await createCampaignWithEmails(prisma, user, sender.id, [
      ...fixtures,
      { status: 'SENT', sentAt: at(5) },
      { status: 'FAILED', failedAt: at(6) },
    ]);

    const expected = await prisma.email.findMany({
      where: { userId: user.id, status: { in: ['SCHEDULED', 'SENDING'] } },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    const { ids, pages } = await getAll(cookie, 'tab=scheduled', 7);
    expect(ids).toEqual(expected.map((e) => e.id));
    expect(pages).toBe(5);
  });

  it('sent tab: SENT + FAILED by completion time descending, with status filters', async () => {
    const { user, sender, cookie } = await signIn(prisma, sessions);
    const { emailIds } = await createCampaignWithEmails(prisma, user, sender.id, [
      { status: 'SENT', sentAt: at(10) },
      { status: 'FAILED', failedAt: at(30) },
      { status: 'SENT', sentAt: at(20) },
      { status: 'SCHEDULED', scheduledAt: at(5) },
    ]);
    const [sent10, failed30, sent20] = emailIds as [string, string, string];

    expect((await getAll(cookie, 'tab=sent', 2)).ids).toEqual([failed30, sent20, sent10]);
    expect((await getAll(cookie, 'tab=sent&status=sent', 10)).ids).toEqual([sent20, sent10]);
    expect((await getAll(cookie, 'tab=sent&status=failed', 10)).ids).toEqual([failed30]);
  });

  it('throttled filter returns only deferred scheduled emails, flagged as throttled', async () => {
    const { user, sender, cookie } = await signIn(prisma, sessions);
    const { emailIds } = await createCampaignWithEmails(prisma, user, sender.id, [
      { scheduledAt: at(1) },
      { scheduledAt: at(2), deferCount: 2 },
    ]);
    const res = await request(app)
      .get('/api/emails?tab=scheduled&status=throttled')
      .set('Cookie', cookie);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([emailIds[1]]);
    expect(res.body.items[0].throttled).toBe(true);
  });

  it('returns the list row shape with subject, snippet and sender email', async () => {
    const { user, sender, cookie } = await signIn(prisma, sessions);
    await createCampaignWithEmails(
      prisma,
      user,
      sender.id,
      [{ toAddress: 'x@example.com', scheduledAt: at(1) }],
      {
        subject: 'Launch',
        bodyHtml: '<p>We are <b>live</b> &amp; ready.</p>',
      },
    );
    const res = await request(app).get('/api/emails?tab=scheduled').set('Cookie', cookie);
    expect(res.body.items[0]).toMatchObject({
      toAddress: 'x@example.com',
      subject: 'Launch',
      snippet: 'We are live & ready.',
      senderEmail: sender.fromEmail,
      status: 'SCHEDULED',
      scheduledAt: at(1).toISOString(),
      sentAt: null,
      throttled: false,
    });
    expect(res.body.nextCursor).toBeNull();
  });

  it("never shows another user's emails", async () => {
    const a = await signIn(prisma, sessions);
    const b = await signIn(prisma, sessions);
    await createCampaignWithEmails(prisma, a.user, a.sender.id, [{}, {}]);
    const res = await request(app).get('/api/emails?tab=scheduled').set('Cookie', b.cookie);
    expect(res.body.items).toEqual([]);
  });

  it('rejects bad queries and cursors', async () => {
    const { cookie } = await signIn(prisma, sessions);
    expect((await request(app).get('/api/emails').set('Cookie', cookie)).status).toBe(400);
    expect(
      (await request(app).get('/api/emails?tab=sent&status=throttled').set('Cookie', cookie))
        .status,
    ).toBe(400);
    expect(
      (await request(app).get('/api/emails?tab=sent&limit=1000').set('Cookie', cookie)).status,
    ).toBe(400);
    const bad = await request(app).get('/api/emails?tab=sent&cursor=garbage').set('Cookie', cookie);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_CURSOR');
  });
});

describe('GET /api/emails/stats', () => {
  it('counts scheduled (incl. sending), sent and failed for the user only', async () => {
    const { user, sender, cookie } = await signIn(prisma, sessions);
    await createCampaignWithEmails(prisma, user, sender.id, [
      { status: 'SCHEDULED' },
      { status: 'SCHEDULED' },
      { status: 'SENDING' },
      { status: 'SENT', sentAt: at(1) },
      { status: 'FAILED', failedAt: at(1) },
      { status: 'FAILED', failedAt: at(2) },
    ]);
    const res = await request(app).get('/api/emails/stats').set('Cookie', cookie);
    expect(res.body).toEqual({ scheduled: 3, sent: 1, failed: 2 });
  });
});

describe('GET /api/emails/:id', () => {
  it('returns the detail with campaign body and sender, never SMTP credentials', async () => {
    const { user, sender, cookie } = await signIn(prisma, sessions);
    const { emailIds, campaignId } = await createCampaignWithEmails(prisma, user, sender.id, [{}], {
      subject: 'Detail',
      bodyHtml: '<p>Full body</p>',
    });
    const res = await request(app).get(`/api/emails/${emailIds[0]}`).set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: emailIds[0],
      bodyHtml: '<p>Full body</p>',
      previewUrl: null,
      sender: { id: sender.id, label: sender.label, fromEmail: sender.fromEmail },
      campaign: { id: campaignId, subject: 'Detail', recipientCount: 1 },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/smtp|pass/i);
  });

  it("404s for an unknown id or another user's email; 400 for a non-uuid", async () => {
    const a = await signIn(prisma, sessions);
    const b = await signIn(prisma, sessions);
    const { emailIds } = await createCampaignWithEmails(prisma, a.user, a.sender.id, [{}]);
    expect(
      (await request(app).get(`/api/emails/${emailIds[0]}`).set('Cookie', b.cookie)).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get('/api/emails/00000000-0000-4000-8000-000000000000')
          .set('Cookie', a.cookie)
      ).status,
    ).toBe(404);
    expect((await request(app).get('/api/emails/nope').set('Cookie', a.cookie)).status).toBe(400);
  });
});
