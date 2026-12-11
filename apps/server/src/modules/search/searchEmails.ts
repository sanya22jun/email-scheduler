import type { Client, estypes } from '@elastic/elasticsearch';
import type { PrismaClient } from '@prisma/client';
import type { EmailStatus, ListEmailsResponse, SearchEmailsQuery } from '@app/shared';
import { AppError } from '../../lib/errors.js';
import { listItemsByIds } from '../emails/queries.js';
import { isSearchUnavailable } from './esClient.js';

/** Statuses per tab: the same split as the list endpoint (plan §4). */
export const TAB_STATUSES: Record<SearchEmailsQuery['tab'], EmailStatus[]> = {
  scheduled: ['SCHEDULED', 'SENDING'],
  sent: ['SENT', 'FAILED'],
};

/** Statuses a search may return: the tab's, narrowed by the optional filter. */
export function allowedStatuses(query: Pick<SearchEmailsQuery, 'tab' | 'status'>): EmailStatus[] {
  if (query.status === 'sent') return ['SENT'];
  if (query.status === 'failed') return ['FAILED'];
  return TAB_STATUSES[query.tab];
}

type SortValues = estypes.SortResults;

const encodeCursor = (values: SortValues) =>
  Buffer.from(JSON.stringify(values)).toString('base64url');

function decodeCursor(raw: string): SortValues {
  try {
    const values: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (
      Array.isArray(values) &&
      values.length === 3 &&
      values.every((v) => typeof v === 'number' || typeof v === 'string' || v === null)
    ) {
      return values as SortValues;
    }
  } catch {
    // fall through
  }
  throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor');
}

export const searchUnavailable = () =>
  new AppError(
    503,
    'SEARCH_UNAVAILABLE',
    'Search is temporarily unavailable. The Scheduled and Sent lists still work.',
  );

// Relevance, then the tab's own date order, then id as a unique tiebreaker.
const byScore: estypes.SortCombinations = { _score: { order: 'desc' } };
const byField = (field: string, sort: estypes.FieldSort): estypes.SortCombinations =>
  ({ [field]: sort }) as estypes.SortCombinations;
const SCHEDULED_SORT: estypes.Sort = [
  byScore,
  byField('scheduledAt', { order: 'asc' }),
  byField('id', { order: 'asc' }),
];
const SENT_SORT: estypes.Sort = [
  byScore,
  byField('completedAt', { order: 'desc', missing: '_last' }),
  byField('id', { order: 'desc' }),
];

/** The Elasticsearch request (exported for tests). */
export function buildSearchRequest(
  index: string,
  userId: string,
  query: SearchEmailsQuery,
): estypes.SearchRequest {
  const scheduled = query.tab === 'scheduled';
  return {
    index,
    size: query.limit + 1, // one extra hit tells us whether there is a next page
    track_total_hits: false,
    _source: false,
    query: {
      bool: {
        filter: [
          { term: { userId } },
          { terms: { status: allowedStatuses(query) } },
          // Same rule as the list: deferred into a later window at least once.
          ...(query.status === 'throttled' ? [{ range: { deferCount: { gt: 0 } } }] : []),
        ],
        must: [
          {
            multi_match: {
              query: query.q,
              fields: ['subject^3', 'toAddress^2', 'bodyText'],
              fuzziness: 'AUTO',
              // An address query ("li.wei@contoso.com") must match all of its parts, or every
              // recipient sharing a domain part like "com" would come back too.
              ...(query.q.includes('@') ? { operator: 'and' as const } : {}),
            },
          },
        ],
        // An exact address match ranks first.
        should: [{ term: { 'toAddress.raw': { value: query.q.toLowerCase(), boost: 10 } } }],
      },
    },
    sort: scheduled ? SCHEDULED_SORT : SENT_SORT,
    ...(query.cursor ? { search_after: decodeCursor(query.cursor) } : {}),
  };
}

/**
 * GET /api/emails/search (plan §8). Elasticsearch picks and orders the matches; the rows
 * themselves come from Postgres so status is never stale. A hit whose row has since moved to
 * the other tab (e.g. just sent), or no longer matches the filter, is left out of this page.
 */
export async function searchEmails(
  deps: { prisma: PrismaClient; es: Client; index: string },
  userId: string,
  query: SearchEmailsQuery,
): Promise<ListEmailsResponse> {
  const request = buildSearchRequest(deps.index, userId, query);
  let hits: estypes.SearchHit[];
  try {
    // No client retries: a person is waiting, and the UI can simply search again.
    hits = (await deps.es.search(request, { maxRetries: 0 })).hits.hits;
  } catch (err) {
    if (isSearchUnavailable(err)) throw searchUnavailable();
    throw err;
  }

  const page = hits.slice(0, query.limit);
  const rows = await listItemsByIds(
    deps.prisma,
    userId,
    page.map((h) => h._id!),
  );
  const allowed = new Set<string>(allowedStatuses(query));
  const items = page
    .map((h) => rows.get(h._id!))
    .filter((r) => r !== undefined && allowed.has(r.status))
    .map((r) => r!)
    .filter((r) => query.status !== 'throttled' || r.throttled);

  const last = page.at(-1);
  return {
    items,
    nextCursor: hits.length > query.limit && last?.sort ? encodeCursor(last.sort) : null,
  };
}
