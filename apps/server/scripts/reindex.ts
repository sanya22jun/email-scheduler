// `pnpm reindex`: rebuild the Elasticsearch index from Postgres behind the ES_INDEX alias.
import { env } from '../src/config/env.js';
import { logger } from '../src/lib/logger.js';
import { prisma } from '../src/lib/prisma.js';
import { createEsClient } from '../src/modules/search/esClient.js';
import { reindex } from '../src/modules/search/reindex.js';

const es = createEsClient(env.ELASTICSEARCH_URL, env.ES_REQUEST_TIMEOUT_MS);
const started = Date.now();
try {
  const result = await reindex({
    prisma,
    es,
    alias: env.ES_INDEX,
    bulkSize: env.INDEX_BULK_SIZE,
    logger,
  });
  logger.info({ ...result, ms: Date.now() - started }, 'reindex complete');
} catch (err) {
  logger.error({ err }, 'reindex failed (the alias still points at the previous index)');
  process.exitCode = 1;
} finally {
  await es.close();
  await prisma.$disconnect();
}
