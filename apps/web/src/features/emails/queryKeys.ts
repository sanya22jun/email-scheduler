import type { EmailFilter, EmailTab } from '@app/shared';

/** TanStack Query keys for everything under /api/emails; invalidate `all` to refresh it all. */
export const emailKeys = {
  all: ['emails'] as const,
  list: (tab: EmailTab, status?: EmailFilter) => ['emails', 'list', tab, status ?? 'all'] as const,
  search: (tab: EmailTab, q: string, status?: EmailFilter) =>
    ['emails', 'search', tab, status ?? 'all', q] as const,
  stats: ['emails', 'stats'] as const,
  detail: (id: string) => ['emails', 'detail', id] as const,
};

/** UI polling for lists and counts (plan §13.2). Pauses while the browser tab is hidden. */
export const LIST_POLL_MS = 15_000;
