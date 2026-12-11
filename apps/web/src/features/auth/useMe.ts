import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MeResponse } from '@app/shared';
import { api } from '@/lib/api';
import { LOGIN_PATH } from '@/lib/authRoutes';

export const meKey = ['auth', 'me'] as const;

/** GET /api/auth/me: the signed-in user for the sidebar card. A 401 sends the browser to /login. */
export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: ({ signal }) => api<MeResponse>('/auth/me', { signal }),
    staleTime: 5 * 60_000,
  });
}

/** POST /api/auth/logout, then a full navigation so no cached data outlives the session. */
export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>('/auth/logout', { method: 'POST' }),
    onSettled: () => {
      queryClient.clear();
      window.location.assign(LOGIN_PATH);
    },
  });
}
