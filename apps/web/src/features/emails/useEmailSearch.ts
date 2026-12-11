import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import type { ListEmailsResponse } from '@app/shared';
import { api } from '@/lib/api';
import { emailKeys } from './queryKeys';
import type { EmailListParams } from './useEmailList';

/** How long typing must pause before a search request goes out (plan §13.2). */
export const SEARCH_DEBOUNCE_MS = 300;

/**
 * GET /api/emails/search for an already-debounced `q`. Same pages as the list; disabled while
 * `q` is blank. Keeps the previous results on screen while the next query loads.
 */
export function useEmailSearch({ tab, status }: EmailListParams, q: string) {
  const query = q.trim();
  return useInfiniteQuery({
    queryKey: emailKeys.search(tab, query, status),
    queryFn: ({ pageParam, signal }) =>
      api<ListEmailsResponse>('/emails/search', {
        query: { q: query, tab, status, cursor: pageParam },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: query.length > 0,
    placeholderData: keepPreviousData,
    // Search is unavailable while Elasticsearch is down: one quick answer beats retries.
    retry: false,
  });
}
