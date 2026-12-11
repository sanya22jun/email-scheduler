import { useInfiniteQuery } from '@tanstack/react-query';
import type { EmailFilter, EmailTab, ListEmailsResponse } from '@app/shared';
import { api } from '@/lib/api';
import { emailKeys } from './queryKeys';

export interface EmailListParams {
  tab: EmailTab;
  status?: EmailFilter;
}

export interface EmailListOptions {
  enabled?: boolean;
  /** Milliseconds between background refetches; false to stop polling. */
  refetchInterval?: number | false;
}

/** GET /api/emails, one keyset page at a time ("Load more"). */
export function useEmailList({ tab, status }: EmailListParams, opts: EmailListOptions = {}) {
  return useInfiniteQuery({
    queryKey: emailKeys.list(tab, status),
    queryFn: ({ pageParam, signal }) =>
      api<ListEmailsResponse>('/emails', { query: { tab, status, cursor: pageParam }, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: opts.enabled ?? true,
    refetchInterval: opts.refetchInterval ?? false,
  });
}
