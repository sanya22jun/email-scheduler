import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ListEmailsResponse } from '@app/shared';
import { createEsClient } from '../../src/modules/search/esClient.js';
import { buildTestApp, signIn } from '../support/app.js';
import { createTestPrisma } from '../support/db.js';
import { createCampaignWithEmails, type EmailFixture } from '../support/fixtures.js';
import { createTestSearch } from '../support/search.js';

const prisma = createTestPrisma();
const search = createTestSearch(prisma);
const { app, sessions } = buildTestApp({ prisma, search: { es: search.es, index: search.alias } });

beforeAll(() => search.ensure());
afterAll(async () => {
  await search.cleanup();
  await prisma.$disconnect();
});

const get = (cookie: string, query: Record<string, string | number>) =>
  request(app).get('/api/emails/search').set('Cookie', cookie).query(query);

async function seed(
  emails: EmailFixture[],
  campaign = {
    subject: 'Quarterly roadmap review',
    bodyHtml: '<p>Agenda: <b>pricing</b> and hiring</p>',
  },
) {
  const who = await signIn(prisma, sessions);
  const { emailIds } = await createCampaignWithEmails(
    prisma,
    who.user,
    who.sender.id,
    emails,
    campaign,
  );
  await search.indexEmails(emailIds);
  return { ...who, emailIds };
}

const addresses = (body: ListEmailsResponse) => body.items.map((i) => i.toAddress);

describe('GET /api/emails/search', () => {
  it('finds by recipient name part, domain, subject word and body word (with typos)', async () => {
    const { cookie } = await seed([
      { toAddress: 'john.doe@acme.com' },
      { toAddress: 'mary@globex.io' },
    ]);
    const tab = 'scheduled';
    expect(addresses((await get(cookie, { q: 'john', tab })).body)).toEqual(['john.doe@acme.com']);
    expect(addresses((await get(cookie, { q: 'acme', tab })).body)).toEqual(['john.doe@acme.com']);
    expect((await get(cookie, { q: 'roadmap', tab })).body.items).toHaveLength(2);
    expect((await get(cookie, { q: 'pricing', tab })).body.items).toHaveLength(2);
    expect((await get(cookie, { q: 'roadmpa', tab })).body.items).toHaveLength(2); // fuzzy
    expect((await get(cookie, { q: 'zzzqqq', tab })).body.items).toHaveLength(0);
  });

  it('returns the same row DTO as the list endpoint', async () => {
    const { cookie } = await seed([{ toAddress: 'dto@example.com', deferCount: 2 }]);
    const res = await get(cookie, { q: 'dto', tab: 'scheduled' });
    expect(res.status).toBe(200);
    const list = await request(app)
      .get('/api/emails')
      .set('Cookie', cookie)
      .query({ tab: 'scheduled' });
    expect(res.body.items).toEqual(list.body.items);
    expect(res.body.items[0]).toMatchObject({
      throttled: true,
      snippet: 'Agenda: pricing and hiring',
    });
  });

  it('an exact address ranks first', async () => {
    const { cookie } = await seed([
      { toAddress: 'sam.smith@acme.com' },
      { toAddress: 'sam@acme.com' },
      { toAddress: 'smith.sam@acme.com' },
    ]);
    const res = await get(cookie, { q: 'sam@acme.com', tab: 'scheduled' });
    expect(res.body.items[0].toAddress).toBe('sam@acme.com');
  });

  it('an address query needs all of its parts: a shared domain alone is not a match', async () => {
    const { cookie } = await seed([
      { toAddress: 'li.wei@contoso.test' },
      { toAddress: 'omar@fabrikam.test' },
    ]);
    const res = await get(cookie, { q: 'li.wei@contoso.test', tab: 'scheduled' });
    expect(addresses(res.body)).toEqual(['li.wei@contoso.test']);
    // A plain word still ORs its terms, ranked by relevance.
    expect((await get(cookie, { q: 'omar contoso', tab: 'scheduled' })).body.items).toHaveLength(2);
  });

  it('filters by tab: Scheduled = scheduled/sending, Sent = sent/failed', async () => {
    const { cookie } = await seed([
      { toAddress: 'a@tabs.test', status: 'SCHEDULED' },
      { toAddress: 'b@tabs.test', status: 'SENDING' },
      { toAddress: 'c@tabs.test', status: 'SENT', sentAt: new Date() },
      { toAddress: 'd@tabs.test', status: 'FAILED', failedAt: new Date() },
    ]);
    expect(addresses((await get(cookie, { q: 'tabs', tab: 'scheduled' })).body).sort()).toEqual([
      'a@tabs.test',
      'b@tabs.test',
    ]);
    expect(addresses((await get(cookie, { q: 'tabs', tab: 'sent' })).body).sort()).toEqual([
      'c@tabs.test',
      'd@tabs.test',
    ]);
  });

  it('applies the list filters: sent / failed on Sent, throttled on Scheduled', async () => {
    const { cookie } = await seed([
      { toAddress: 'on-time@filters.test', status: 'SCHEDULED' },
      { toAddress: 'deferred@filters.test', status: 'SCHEDULED', deferCount: 1 },
      { toAddress: 'delivered@filters.test', status: 'SENT', sentAt: new Date() },
      { toAddress: 'bounced@filters.test', status: 'FAILED', failedAt: new Date() },
    ]);
    const q = 'filters';
    expect(
      addresses((await get(cookie, { q, tab: 'scheduled', status: 'throttled' })).body),
    ).toEqual(['deferred@filters.test']);
    expect(addresses((await get(cookie, { q, tab: 'sent', status: 'sent' })).body)).toEqual([
      'delivered@filters.test',
    ]);
    expect(addresses((await get(cookie, { q, tab: 'sent', status: 'failed' })).body)).toEqual([
      'bounced@filters.test',
    ]);
    // A filter from the other tab is rejected, as on the list endpoint.
    expect((await get(cookie, { q, tab: 'sent', status: 'throttled' })).status).toBe(400);
    expect((await get(cookie, { q, tab: 'scheduled', status: 'failed' })).status).toBe(400);
  });

  it("only ever returns the signed-in user's emails", async () => {
    await seed([{ toAddress: 'secret@private.test' }]);
    const other = await seed([{ toAddress: 'mine@private.test' }]);
    expect(addresses((await get(other.cookie, { q: 'private', tab: 'scheduled' })).body)).toEqual([
      'mine@private.test',
    ]);
  });

  it('status comes from Postgres: a row that moved tabs is not shown with a stale status', async () => {
    const { cookie, emailIds } = await seed([{ toAddress: 'moving@stale.test' }]);
    // Sent, but the index job has not run yet.
    await prisma.email.update({
      where: { id: emailIds[0]! },
      data: { status: 'SENT', sentAt: new Date() },
    });
    expect((await get(cookie, { q: 'stale', tab: 'scheduled' })).body.items).toHaveLength(0);

    await search.indexEmails(emailIds); // the index catches up
    const sent = await get(cookie, { q: 'stale', tab: 'sent' });
    expect(sent.body.items.map((i: { status: string }) => i.status)).toEqual(['SENT']);
  });

  it('pages with an opaque cursor: no duplicates, nothing missed', async () => {
    const { cookie } = await seed(
      Array.from({ length: 7 }, (_, i) => ({
        toAddress: `page${i}@paging.test`,
        scheduledAt: new Date(Date.now() + i * 60_000),
      })),
    );
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const res = await get(cookie, {
        q: 'paging',
        tab: 'scheduled',
        limit: 3,
        ...(cursor ? { cursor } : {}),
      });
      expect(res.status).toBe(200);
      seen.push(...addresses(res.body));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    // Equal relevance → the tab's date order.
    expect(seen).toEqual(Array.from({ length: 7 }, (_, i) => `page${i}@paging.test`));
  });

  it('validates the query and the cursor', async () => {
    const { cookie } = await seed([{}]);
    expect((await get(cookie, { q: '   ', tab: 'scheduled' })).status).toBe(400);
    expect((await get(cookie, { q: 'x', tab: 'nope' })).status).toBe(400);
    const bad = await get(cookie, { q: 'x', tab: 'scheduled', cursor: 'not-a-cursor' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_CURSOR');
  });

  it('requires a session', async () => {
    expect(
      (await request(app).get('/api/emails/search').query({ q: 'x', tab: 'sent' })).status,
    ).toBe(401);
  });
});

describe('search when Elasticsearch is unavailable', () => {
  it('returns 503 SEARCH_UNAVAILABLE when ES is unreachable, while the lists keep working', async () => {
    const deadEs = createEsClient('http://127.0.0.1:9', 1000); // nothing listens on port 9
    const down = buildTestApp({ prisma, search: { es: deadEs, index: 'whatever' } });
    const who = await signIn(prisma, down.sessions);

    const res = await request(down.app)
      .get('/api/emails/search')
      .set('Cookie', who.cookie)
      .query({ q: 'anything', tab: 'scheduled' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SEARCH_UNAVAILABLE');

    const list = await request(down.app)
      .get('/api/emails')
      .set('Cookie', who.cookie)
      .query({ tab: 'scheduled' });
    expect(list.status).toBe(200);
    await deadEs.close();
  });

  it('returns 503 when the index does not exist yet', async () => {
    const { cookie } = await seed([{}]);
    const noIndex = buildTestApp({
      prisma,
      search: { es: search.es, index: `${search.alias}-missing` },
    });
    const res = await request(noIndex.app)
      .get('/api/emails/search')
      .set('Cookie', cookie) // every test app signs sessions with the same test secret
      .query({ q: 'x', tab: 'scheduled' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SEARCH_UNAVAILABLE');
  });
});
