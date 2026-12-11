'use client';

import { Clock, Send } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { buttonClasses } from '@/components/ui';
import { tabCounts, useEmailStats } from '@/features/emails/useEmailStats';
import { Logo } from './Logo';
import { NavItem } from './NavItem';
import { UserMenu } from './UserMenu';

const isUnder = (pathname: string, base: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

/** Left column (frames 2–3): logo, user card, Compose, and the Scheduled / Sent tabs. */
export function Sidebar() {
  const pathname = usePathname();
  const stats = useEmailStats();
  const counts = stats.data ? tabCounts(stats.data) : undefined;

  return (
    <aside className="flex w-64 shrink-0 flex-col gap-2.5 overflow-y-auto px-2.5 pt-5 pb-4">
      <Link href="/scheduled" aria-label="Scheduled emails" className="mb-2 self-start px-2.5">
        <Logo />
      </Link>
      <UserMenu />
      <Link
        href="/compose"
        className={buttonClasses({ variant: 'outline-pill', fullWidth: true, className: 'h-9' })}
      >
        Compose
      </Link>
      <nav aria-label="Mailboxes" className="mt-4 flex flex-col gap-1">
        <p className="px-3 pb-1 text-[11px] tracking-wide text-ink-faint uppercase">Core</p>
        <NavItem
          href="/scheduled"
          icon={<Clock />}
          label="Scheduled"
          count={counts?.scheduled}
          active={isUnder(pathname, '/scheduled')}
        />
        <NavItem
          href="/sent"
          icon={<Send />}
          label="Sent"
          count={counts?.sent}
          active={isUnder(pathname, '/sent')}
        />
      </nav>
    </aside>
  );
}
