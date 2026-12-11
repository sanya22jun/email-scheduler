import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ensureIndex,
  firstIndexName,
  indicesForAlias,
} from '../../../src/modules/search/esClient.js';
import {
  BODY_TEXT_MAX_CHARS,
  INDEX_MAPPINGS,
  INDEX_SETTINGS,
  type EmailDoc,
} from '../../../src/modules/search/mapping.js';
import { reindex } from '../../../src/modules/search/reindex.js';
import { createTestPrisma, createTestUser } from '../../support/db.js';
import { createCampaignWithEmails, createTestSender } from '../../support/fixtures.js';
import { createTestSearch } from '../../support/search.js';

/** Indexer + index management against the real Elasticsearch (private alias per file). */
const prisma = createTestPrisma();
const search = createTestSearch(prisma, { bulkSize: 2 });
const { es, alias } = search;

beforeAll(() => search.ensure());
afterAll(async () => {
  await search.cleanup();
  await prisma.$disconnect();
});

const getDoc = async (id: string) =>
  (await es.get<EmailDoc>({ index: alias, id }, { ignore: [404] })).found
    ? (await es.get<EmailDoc>({ index: alias, id }))._source!
    : null;

async function seedCampaign(n: number, bodyHtml = '<p>Hello <b>world</b> &amp; friends</p>') {
  const user = await createTestUser(prisma);
  const sender = await createTestSender(prisma, user);
  const { campaignId, emailIds } = await createCampaignWithEmails(
    prisma,
    user,
    sender.id,
    Array.from({ length: n }, (_, i) => ({ toAddress: `john.doe${i}+tag@acme.co.uk` })),
    { subject: 'Quarterly roadmap', bodyHtml },
  );
  return { user, sender, campaignId, emailIds };
}

describe('search index management', () => {
  it('ensureIndex creates a versioned index behind the alias, and is idempotent under races', async () => {
    await Promise.all([search.ensure(), search.ensure(), search.ensure()]);
    expect(await indicesForAlias(es, alias)).toEqual([firstIndexName(alias)]);
    const mapping = await es.indices.getMapping({ index: alias });
    const props = mapping[firstIndexName(alias)]!.mappings.properties!;
    expect(props.toAddress).toMatchObject({ type: 'text', analyzer: 'email_parts' });
    expect(props.status).toMatchObject({ type: 'keyword' });
  });

  it('ensureIndex adds fields that were added to the mapping after the index was created', async () => {
    // An index from before `deferCount` existed, behind its own alias (cleaned up with ours).
    const legacy = `${alias}-legacy`;
    const { deferCount: _dropped, ...oldProps } = INDEX_MAPPINGS.properties!;
    await es.indices.create({
      index: firstIndexName(legacy),
      settings: INDEX_SETTINGS,
      mappings: { ...INDEX_MAPPINGS, properties: oldProps },
      aliases: { [legacy]: { is_write_index: true } },
    });
    await ensureIndex(es, legacy, search.logger);
    const mapping = await es.indices.getMapping({ index: legacy });
    expect(mapping[firstIndexName(legacy)]!.mappings.properties!.deferCount).toMatchObject({
      type: 'integer',
    });
  });

  it('the address analyzer splits on punctuation and lower-cases', async () => {
    const { tokens } = await es.indices.analyze({
      index: alias,
      analyzer: 'email_parts',
      text: 'John.Doe+tag@ACME.co.uk',
    });
    expect(tokens!.map((t) => t.token)).toEqual(['john', 'doe', 'tag', 'acme', 'co', 'uk']);
  });
});

describe('indexer processor', () => {
  it('EMAIL: upserts the document from the current row, body as plain text', async () => {
    const { emailIds, user, campaignId, sender } = await seedCampaign(1);
    await search.indexEmails(emailIds);
    const doc = await getDoc(emailIds[0]!);
    expect(doc).toMatchObject({
      id: emailIds[0],
      userId: user.id,
      campaignId,
      senderEmail: sender.fromEmail,
      status: 'SCHEDULED',
      deferCount: 0,
      toAddress: 'john.doe0+tag@acme.co.uk',
      subject: 'Quarterly roadmap',
      bodyText: 'Hello world & friends',
      sentAt: null,
      completedAt: null,
    });

    // Re-running after a change writes the latest state (last write wins).
    const sentAt = new Date();
    await prisma.email.update({ where: { id: emailIds[0]! }, data: { status: 'SENT', sentAt } });
    await search.indexEmails(emailIds);
    expect(await getDoc(emailIds[0]!)).toMatchObject({
      status: 'SENT',
      sentAt: sentAt.toISOString(),
      completedAt: sentAt.toISOString(),
    });
  });

  it('EMAIL: a row that no longer exists deletes its document (and a missing doc is fine)', async () => {
    const { emailIds } = await seedCampaign(1);
    await search.indexEmails(emailIds);
    await prisma.email.delete({ where: { id: emailIds[0]! } });
    await search.indexEmails(emailIds);
    expect(await getDoc(emailIds[0]!)).toBeNull();
    await search.indexEmails(emailIds); // already gone: still succeeds
  });

  it('keeps only the first 5 KB of body text', async () => {
    const { emailIds } = await seedCampaign(1, `<p>${'word '.repeat(3000)}</p>`);
    await search.indexEmails(emailIds);
    expect((await getDoc(emailIds[0]!))!.bodyText.length).toBe(BODY_TEXT_MAX_CHARS);
  });

  it('CAMPAIGN: bulk-indexes every email in chunks', async () => {
    const { campaignId, emailIds } = await seedCampaign(5); // bulkSize 2 → 3 chunks
    await search.index({ kind: 'CAMPAIGN', campaignId });
    const { count } = await es.count({ index: alias, query: { term: { campaignId } } });
    expect(count).toBe(5);
    for (const id of emailIds) expect(await getDoc(id)).not.toBeNull();
  });

  it('CAMPAIGN: a deleted campaign removes its documents', async () => {
    const { campaignId } = await seedCampaign(3);
    await search.index({ kind: 'CAMPAIGN', campaignId });
    await prisma.email.deleteMany({ where: { campaignId } });
    await prisma.campaign.delete({ where: { id: campaignId } });
    await search.index({ kind: 'CAMPAIGN', campaignId });
    const { count } = await es.count({ index: alias, query: { term: { campaignId } } });
    expect(count).toBe(0);
  });
});

describe('reindex', () => {
  it('builds a new index from Postgres and swaps the alias atomically', async () => {
    const { campaignId, emailIds, user } = await seedCampaign(3);
    const before = await indicesForAlias(es, alias);

    const result = await reindex({
      prisma,
      es,
      alias,
      bulkSize: 2,
      logger: search.logger,
      userId: user.id,
    });

    expect(await indicesForAlias(es, alias)).toEqual([result.index]);
    expect(result.removed).toEqual(before);
    for (const old of before) expect(await es.indices.exists({ index: old })).toBe(false);
    expect(result.indexed).toBe(3);
    const { count } = await es.count({ index: alias, query: { term: { campaignId } } });
    expect(count).toBe(3);
    expect(await getDoc(emailIds[0]!)).not.toBeNull();
  });
});
