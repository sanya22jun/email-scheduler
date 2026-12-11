import type { Client } from '@elastic/elasticsearch';
import type { PrismaClient } from '@prisma/client';
import type { Job } from 'bullmq';
import type { Logger } from 'pino';
import type { SearchIndexJobData } from '../../queues/names.js';
import { ensureIndex } from './esClient.js';
import { bodyTextOf, toEmailDoc, type EmailDoc } from './mapping.js';

export interface IndexerDeps {
  prisma: PrismaClient;
  es: Client;
  /** ES_INDEX alias. */
  index: string;
  bulkSize: number;
  logger: Logger;
}

export type IndexOutcome =
  | { kind: 'EMAIL'; action: 'indexed' | 'deleted' }
  | { kind: 'CAMPAIGN'; indexed: number; deleted: boolean };

const emailSelect = {
  id: true,
  userId: true,
  campaignId: true,
  status: true,
  deferCount: true,
  toAddress: true,
  scheduledAt: true,
  sentAt: true,
  failedAt: true,
  createdAt: true,
} as const;

/** Bulk-index documents; any per-item failure fails the job so BullMQ retries it. */
export async function bulkIndex(es: Client, index: string, docs: EmailDoc[]): Promise<void> {
  if (docs.length === 0) return;
  const res = await es.bulk({
    operations: docs.flatMap((doc) => [{ index: { _index: index, _id: doc.id } }, doc]),
  });
  if (res.errors) {
    const failed = res.items.filter((i) => i.index?.error);
    const first = failed[0]?.index?.error;
    throw new Error(
      `bulk index: ${failed.length} of ${docs.length} failed (${first?.type}: ${first?.reason})`,
    );
  }
}

/**
 * Iterates a campaign's emails as index documents, `pageSize` at a time (keyset on id).
 * Shared by the CAMPAIGN job and `pnpm reindex`.
 */
export async function* campaignDocs(
  prisma: PrismaClient,
  campaign: { id: string; subject: string; bodyHtml: string; sender: { fromEmail: string } },
  pageSize: number,
  where: { updatedAt?: { gte: Date } } = {},
): AsyncGenerator<EmailDoc[]> {
  const meta = { subject: campaign.subject, bodyText: bodyTextOf(campaign.bodyHtml) };
  let after: string | undefined;
  for (;;) {
    const page = await prisma.email.findMany({
      where: { campaignId: campaign.id, ...where, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' },
      take: pageSize,
      select: emailSelect,
    });
    if (page.length === 0) return;
    yield page.map((e) => toEmailDoc(e, meta, campaign.sender.fromEmail));
    after = page.at(-1)!.id;
    if (page.length < pageSize) return;
  }
}

/**
 * search-index processor (plan §8). Jobs carry only ids; the processor re-reads Postgres, so
 * every run writes the latest state (last write wins, idempotent, safe to retry or repeat).
 */
export function createIndexerProcessor(deps: IndexerDeps) {
  // Make sure the alias + mapping exist before the first write: writing to a missing name
  // would make ES auto-create a plain index with a guessed mapping. Retried after a failure.
  let ready: Promise<void> | null = null;
  const ensureReady = () => {
    ready ??= ensureIndex(deps.es, deps.index, deps.logger).catch((err: unknown) => {
      ready = null;
      throw err;
    });
    return ready;
  };

  return async function processIndexJob(job: Job<SearchIndexJobData>): Promise<IndexOutcome> {
    await ensureReady();
    const data = job.data;

    if (data.kind === 'EMAIL') {
      const email = await deps.prisma.email.findUnique({
        where: { id: data.emailId },
        select: {
          ...emailSelect,
          campaign: { select: { subject: true, bodyHtml: true } },
          sender: { select: { fromEmail: true } },
        },
      });
      if (!email) {
        await deps.es.delete({ index: deps.index, id: data.emailId }, { ignore: [404] });
        return { kind: 'EMAIL', action: 'deleted' };
      }
      await deps.es.index({
        index: deps.index,
        id: email.id,
        document: toEmailDoc(
          email,
          { subject: email.campaign.subject, bodyText: bodyTextOf(email.campaign.bodyHtml) },
          email.sender.fromEmail,
        ),
      });
      return { kind: 'EMAIL', action: 'indexed' };
    }

    const campaign = await deps.prisma.campaign.findUnique({
      where: { id: data.campaignId },
      select: { id: true, subject: true, bodyHtml: true, sender: { select: { fromEmail: true } } },
    });
    if (!campaign) {
      await deps.es.deleteByQuery(
        {
          index: deps.index,
          query: { term: { campaignId: data.campaignId } },
          conflicts: 'proceed',
        },
        { ignore: [404] },
      );
      return { kind: 'CAMPAIGN', indexed: 0, deleted: true };
    }
    let indexed = 0;
    for await (const docs of campaignDocs(deps.prisma, campaign, deps.bulkSize)) {
      await bulkIndex(deps.es, deps.index, docs);
      indexed += docs.length;
    }
    return { kind: 'CAMPAIGN', indexed, deleted: false };
  };
}
