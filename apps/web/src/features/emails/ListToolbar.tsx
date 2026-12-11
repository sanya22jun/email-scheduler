'use client';

import { ListFilter, RefreshCw, Search, X } from 'lucide-react';
import type { EmailTab } from '@app/shared';
import {
  IconButton,
  Input,
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@/components/ui';
import { TAB_FILTERS, type FilterValue } from './rowPill';

export interface ListToolbarProps {
  tab: EmailTab;
  search: string;
  onSearchChange: (value: string) => void;
  filter: FilterValue;
  onFilterChange: (value: FilterValue) => void;
  onRefresh: () => void;
  refreshing: boolean;
}

/** Search, filter and refresh above the list (frames 2–3). */
export function ListToolbar({
  tab,
  search,
  onSearchChange,
  filter,
  onFilterChange,
  onRefresh,
  refreshing,
}: ListToolbarProps) {
  const filtered = filter !== 'all';
  return (
    <div className="flex items-center gap-2 px-4 py-4">
      <Input
        variant="search"
        type="search"
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onSearchChange('')}
        placeholder="Search"
        aria-label={`Search ${tab} emails`}
        leading={<Search />}
        trailing={
          search ? (
            <IconButton
              label="Clear search"
              icon={<X />}
              size="sm"
              tooltip={false}
              onClick={() => onSearchChange('')}
              className="-mr-1.5 size-6"
            />
          ) : null
        }
        wrapperClassName="max-w-[670px]"
        className="[&::-webkit-search-cancel-button]:hidden"
      />
      <Menu>
        <MenuTrigger asChild>
          <IconButton
            label={filtered ? 'Filter (active)' : 'Filter'}
            icon={<ListFilter />}
            active={filtered}
            tooltip="Filter"
          />
        </MenuTrigger>
        <MenuContent align="end">
          <MenuLabel>Show</MenuLabel>
          <MenuRadioGroup value={filter} onValueChange={(v) => onFilterChange(v as FilterValue)}>
            {TAB_FILTERS[tab].map((f) => (
              <MenuRadioItem key={f.value} value={f.value}>
                {f.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
      <IconButton label="Refresh" icon={<RefreshCw />} loading={refreshing} onClick={onRefresh} />
    </div>
  );
}
