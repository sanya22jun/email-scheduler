import { useQuery } from '@tanstack/react-query';
import type { EmailStats } from '@app/shared';
import { api } from '@/lib/api';
import { emailKeys, LIST_POLL_MS } from './queryKeys';

/** GET /api/emails/stats for the sidebar counts; polls so counts move as emails send. */
export function useEmailStats() {
  return useQuery({
    queryKey: emailKeys.stats,
    queryFn: ({ signal }) => api<EmailStats>('/emails/stats', { signal }),
    refetchInterval: LIST_POLL_MS,
  });
}

/** Sidebar numbers: each tab's count is the number of rows that tab lists. */
export function tabCounts(stats: EmailStats): { scheduled: number; sent: number } {
  return { scheduled: stats.scheduled, sent: stats.sent + stats.failed };
}
