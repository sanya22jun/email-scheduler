'use client';

import { ChevronDown, Hash, LogOut } from 'lucide-react';
import {
  Avatar,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
  Skeleton,
} from '@/components/ui';
import { useLogout, useMe } from '@/features/auth/useMe';

/** User card at the top of the sidebar; opens Slack (Phase 16) and Logout. */
export function UserMenu() {
  const me = useMe();
  const logout = useLogout();

  if (!me.data) {
    return (
      <div
        className="flex h-[54px] items-center gap-2.5 rounded-xl bg-field px-2.5"
        aria-busy="true"
      >
        <Skeleton className="size-8 rounded-full bg-line" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="h-3 w-24 bg-line" />
          <Skeleton className="h-2.5 w-32 bg-line" />
        </div>
      </div>
    );
  }

  const { name, email, avatarUrl } = me.data;
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          className="flex h-[54px] w-full items-center gap-2.5 rounded-xl bg-field px-2.5 text-left outline-none transition-colors hover:bg-line-soft focus-visible:ring-2 focus-visible:ring-brand/30 data-[state=open]:bg-line-soft"
        >
          <Avatar name={name || email} src={avatarUrl} size="md" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-ink">{name || email}</span>
            <span className="block truncate text-[11px] text-ink-muted">{email}</span>
          </span>
          <ChevronDown size={16} aria-hidden className="shrink-0 text-ink-faint" />
        </button>
      </MenuTrigger>
      <MenuContent align="start" className="w-[var(--radix-dropdown-menu-trigger-width)]">
        <MenuLabel>Slack</MenuLabel>
        {/* Wired up in Phase 16 (connect, status, test, disconnect). */}
        <MenuItem disabled>
          <Hash /> Connect Slack
          <span className="ml-auto text-[11px] text-ink-faint">Soon</span>
        </MenuItem>
        <MenuSeparator />
        <MenuItem destructive disabled={logout.isPending} onSelect={() => logout.mutate()}>
          <LogOut /> Logout
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
