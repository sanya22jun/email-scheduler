import type { Client } from '@elastic/elasticsearch';
import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import { createIndex, swapAlias, versionedIndexName } from './esClient.js';
import { bulkIndex, campaignDocs } from './indexer.processor.js';
import { bodyTextOf, toEmailDoc } from './mapping.js';

export interface ReindexDeps {
  prisma: PrismaClient;
  es: Client;
  /** ES_INDEX alias. */
  alias: string;
  bulkSize: number;
  logger: Logger;
  /** Rows touched this long before a pass started are re-read too (clock safety margin). */
  catchUpMarginMs?: number;
  /**
   * TESTS ONLY (they share one database): rebuild from this user's rows. The new index then
   * holds nothing else, so never pass it to a real rebuild. `scripts/reindex.ts` does not.
   */
  userId?: string;
}

export interface ReindexResult {
  index: string;
  indexed: number;
  caughtUp: number;
  removed: string[];
}

/**
 * Rebuilds the search index from Postgres with no search downtime:
 *  1. create a new versioned index and bulk-load every email into it;
 *  2. catch up rows changed while that ran (index jobs were still writing to the old index);
 *  3. atomically point the alias at the new index, then catch up once more and drop the old.
 */
export async function reindex(deps: ReindexDeps): Promise<ReindexResult> {
  const margin = deps.catchUpMarginMs ?? 5000;
  const index = versionedIndexName(deps.alias);
  await createIndex(deps.es, index);
  deps.logger.info({ index }, 'reindex: created new index');

  const started = new Date(Date.now() - margin);
  let indexed = 0;
  let after: string | undefined;
  for (;;) {
    const campaigns = await deps.prisma.campaign.findMany({
      where: {
        ...(deps.userId ? { userId: deps.userId } : {}),
        ...(after ? { id: { gt: after } } : {}),
      },
      orderBy: { id: 'asc' },
      take: deps.bulkSize,
      select: { id: true, subject: true, bodyHtml: true, sender: { select: { fromEmail: true } } },
    });
    for (const campaign of campaigns) {
      for await (const docs of campaignDocs(deps.prisma, campaign, deps.bulkSize)) {
        await bulkIndex(deps.es, index, docs);
        indexed += docs.length;
      }
    }
    if (campaigns.length < deps.bulkSize) break;
    after = campaigns.at(-1)!.id;
  }
  deps.logger.info({ index, indexed }, 'reindex: bulk load done');

  const beforeSwap = new Date(Date.now() - margin);
  let caughtUp = await catchUp(deps, index, started);
  const removed = await swapAlias(deps.es, deps.alias, index);
  caughtUp += await catchUp(deps, deps.alias, beforeSwap);
  for (const old of removed) await deps.es.indices.delete({ index: old }, { ignore: [404] });

  await deps.es.indices.refresh({ index });
  deps.logger.info(
    { alias: deps.alias, index, indexed, caughtUp, removed },
    'reindex: alias swapped',
  );
  return { index, indexed, caughtUp, removed };
}

/** Re-indexes emails changed since `since` (updatedAt), in pages. */
async function catchUp(deps: ReindexDeps, target: string, since: Date): Promise<number> {
  const bodyText = new Map<string, string>();
  let count = 0;
  let after: string | undefined;
  for (;;) {
    const rows = await deps.prisma.email.findMany({
      where: {
        updatedAt: { gte: since },
        ...(deps.userId ? { userId: deps.userId } : {}),
        ...(after ? { id: { gt: after } } : {}),
      },
      orderBy: { id: 'asc' },
      take: deps.bulkSize,
      include: {
        campaign: { select: { subject: true, bodyHtml: true } },
        sender: { select: { fromEmail: true } },
      },
    });
    const docs = rows.map((e) => {
      if (!bodyText.has(e.campaignId)) bodyText.set(e.campaignId, bodyTextOf(e.campaign.bodyHtml));
      return toEmailDoc(
        e,
        { subject: e.campaign.subject, bodyText: bodyText.get(e.campaignId)! },
        e.sender.fromEmail,
      );
    });
    await bulkIndex(deps.es, target, docs);
    count += docs.length;
    if (rows.length < deps.bulkSize) return count;
    after = rows.at(-1)!.id;
  }
}
