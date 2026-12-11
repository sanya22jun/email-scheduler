import { useQuery } from '@tanstack/react-query';
import type { EmailDetail } from '@app/shared';
import { emailKeys, LIST_POLL_MS } from '@/features/emails/queryKeys';
import { api } from '@/lib/api';

const settled = (d?: EmailDetail) => d?.status === 'SENT' || d?.status === 'FAILED';

/** GET /api/emails/:id; keeps polling while the email is still waiting to go out. */
export function useEmailDetail(id: string) {
  return useQuery({
    queryKey: emailKeys.detail(id),
    queryFn: ({ signal }) => api<EmailDetail>(`/emails/${encodeURIComponent(id)}`, { signal }),
    refetchInterval: (q) => (settled(q.state.data) ? false : LIST_POLL_MS),
  });
}
