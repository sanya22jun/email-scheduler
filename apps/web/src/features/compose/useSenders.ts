import { useQuery } from '@tanstack/react-query';
import type { ListSendersResponse } from '@app/shared';
import { api } from '@/lib/api';

/** GET /api/senders: the user's Ethereal senders (created on first call). */
export function useSenders() {
  return useQuery({
    queryKey: ['senders'],
    queryFn: ({ signal }) => api<ListSendersResponse>('/senders', { signal }),
    staleTime: 5 * 60_000,
  });
}
