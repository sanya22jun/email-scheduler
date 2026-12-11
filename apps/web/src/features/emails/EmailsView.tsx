'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { EmailTab } from '@app/shared';
import { Button } from '@/components/ui';
import { ApiError, errorMessage } from '@/lib/api';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { EmailList, type EmailListState } from './EmailList';
import { emptyCopy } from './emptyCopy';
import { ListToolbar } from './ListToolbar';
import { emailKeys, LIST_POLL_MS } from './queryKeys';
import { toStatus, type FilterValue } from './rowPill';
import { useEmailList } from './useEmailList';
import { SEARCH_DEBOUNCE_MS, useEmailSearch } from './useEmailSearch';

export interface EmailsViewProps {
  tab: EmailTab;
}

/** Scheduled / Sent page body: toolbar plus the list, the search results or a state. */
export function EmailsView({ tab }: EmailsViewProps) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterValue>('all');
  const [refreshing, setRefreshing] = useState(false);

  const q = useDebouncedValue(search, SEARCH_DEBOUNCE_MS).trim();
  const searching = q.length > 0;
  const params = { tab, status: toStatus(filter) };

  const list = useEmailList(params, {
    enabled: !searching,
    // Scheduled rows change on their own (sends, throttling); Sent only grows.
    refetchInterval: tab === 'scheduled' ? LIST_POLL_MS : false,
  });
  const results = useEmailSearch(params, q);
  const active = searching ? results : list;

  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([
        active.refetch(),
        queryClient.invalidateQueries({ queryKey: emailKeys.stats }),
      ]);
    } finally {
      setRefreshing(false);
    }
  }

  const clearSearch = () => setSearch('');
  const clearFilter = () => setFilter('all');

  let state: EmailListState;
  if (active.data) {
    const items = active.data.pages.flatMap((p) => p.items);
    if (items.length === 0) {
      const copy = emptyCopy(tab, filter, searching ? q : '');
      state = {
        kind: 'empty',
        title: copy.title,
        description: copy.description,
        action:
          copy.cta === 'compose' ? (
            'compose'
          ) : (
            <Button
              variant="outline-pill"
              size="sm"
              onClick={copy.cta === 'clear-search' ? clearSearch : clearFilter}
            >
              {copy.cta === 'clear-search' ? 'Clear search' : 'Show all'}
            </Button>
          ),
      };
    } else {
      state = {
        kind: 'rows',
        items,
        hasMore: active.hasNextPage,
        loadingMore: active.isFetchingNextPage,
        onLoadMore: () => void active.fetchNextPage(),
      };
    }
  } else if (active.isError) {
    const searchDown =
      searching && active.error instanceof ApiError && active.error.code === 'SEARCH_UNAVAILABLE';
    state = {
      kind: 'error',
      title: searchDown ? 'Search is unavailable' : "Couldn't load emails",
      message: errorMessage(active.error),
      action: (
        <Button
          variant="outline-pill"
          size="sm"
          onClick={searchDown ? clearSearch : () => void active.refetch()}
        >
          {searchDown ? 'Back to the list' : 'Try again'}
        </Button>
      ),
    };
  } else {
    state = { kind: 'loading' };
  }

  return (
    <div className="flex min-h-full flex-col">
      <ListToolbar
        tab={tab}
        search={search}
        onSearchChange={setSearch}
        filter={filter}
        onFilterChange={setFilter}
        onRefresh={() => void refresh()}
        refreshing={refreshing}
      />
      <div className="flex-1">
        <EmailList state={state} />
      </div>
    </div>
  );
}
