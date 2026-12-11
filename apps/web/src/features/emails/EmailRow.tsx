import { Clock, Star } from 'lucide-react';
import Link from 'next/link';
import type { EmailListItem } from '@app/shared';
import { Pill } from '@/components/ui';
import { rowPill } from './rowPill';

export interface EmailRowProps {
  item: EmailListItem;
}

/** One list row (frames 2–3): recipient · status pill · subject - snippet · star. */
export function EmailRow({ item }: EmailRowProps) {
  const pill = rowPill(item);
  return (
    <li>
      <Link
        href={`/emails/${item.id}`}
        className="group flex h-14 items-center gap-4 border-b border-line-soft px-6 text-sm transition-colors hover:bg-panel focus-visible:bg-panel focus-visible:outline-none"
      >
        <span className="w-48 shrink-0 truncate text-ink" title={item.toAddress}>
          To: {item.toAddress}
        </span>
        <Pill
          tone={pill.tone}
          icon={pill.clock ? <Clock aria-hidden /> : undefined}
          title={pill.title}
        >
          {pill.label}
        </Pill>
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium text-ink">{item.subject}</span>
          {item.snippet ? <span className="text-ink-faint"> - {item.snippet}</span> : null}
        </span>
        {/* Starring is not part of this app; the icon is decoration from the design. */}
        <Star size={16} aria-hidden className="shrink-0 text-ink-ghost" />
      </Link>
    </li>
  );
}
