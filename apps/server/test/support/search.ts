import { randomBytes } from 'node:crypto';
import type { Job } from 'bullmq';
import { pino } from 'pino';
import type { PrismaClient } from '@prisma/client';
import { createEsClient, ensureIndex } from '../../src/modules/search/esClient.js';
import { createIndexerProcessor } from '../../src/modules/search/indexer.processor.js';
import type { SearchIndexJobData } from '../../src/queues/names.js';

export const TEST_ES_URL = process.env.TEST_ELASTICSEARCH_URL ?? 'http://127.0.0.1:9200';

/**
 * A private alias per test file (`test-<hex>`) on the real dev Elasticsearch. `cleanup()`
 * deletes every index behind it, so tests never touch the dev index or each other's.
 */
export function createTestSearch(prisma: PrismaClient, opts: { bulkSize?: number } = {}) {
  const es = createEsClient(TEST_ES_URL, 10_000);
  const alias = `test-${randomBytes(4).toString('hex')}`;
  const logger = pino({ level: 'silent' });
  const process = createIndexerProcessor({
    prisma,
    es,
    index: alias,
    bulkSize: opts.bulkSize ?? 500,
    logger,
  });

  return {
    es,
    alias,
    logger,
    ensure: () => ensureIndex(es, alias, logger),
    /** Runs index jobs inline (no queue), then refreshes so the docs are searchable. */
    async index(...jobs: SearchIndexJobData[]) {
      for (const data of jobs) await process({ data } as Job<SearchIndexJobData>);
      await es.indices.refresh({ index: alias });
    },
    async indexEmails(ids: string[]) {
      await this.index(...ids.map((emailId) => ({ kind: 'EMAIL' as const, emailId })));
    },
    async cleanup() {
      // ES 8 refuses wildcard deletes (destructive_requires_name), so delete by exact name.
      const names = Object.keys(await es.indices.get({ index: `${alias}*` }));
      if (names.length > 0) await es.indices.delete({ index: names }, { ignore: [404] });
      await es.close();
    },
  };
}
