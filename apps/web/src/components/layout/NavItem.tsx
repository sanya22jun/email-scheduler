import Link from 'next/link';
import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface NavItemProps {
  href: string;
  icon: ReactNode;
  label: string;
  /** undefined while loading (shows a placeholder); null hides the count. */
  count?: number | null;
  active?: boolean;
}

/** Sidebar entry (frames 2–3): icon, label, right-aligned count; light green when active. */
export function NavItem({ href, icon, label, count, active = false }: NavItemProps) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm transition-colors [&_svg]:size-4 [&_svg]:shrink-0',
        'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand',
        active
          ? 'bg-brand-soft font-semibold text-ink'
          : 'text-ink-soft hover:bg-field hover:text-ink',
      )}
    >
      <span className={active ? 'text-ink' : 'text-ink-soft'}>{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {count === undefined ? (
        <Skeleton className="h-3 w-6" />
      ) : count === null ? null : (
        <span className="text-xs font-normal text-ink-muted tabular-nums">
          {count.toLocaleString()}
        </span>
      )}
    </Link>
  );
}
