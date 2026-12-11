import type { EmailFilter, EmailListItem, EmailTab } from '@app/shared';
import type { PillTone } from '@/components/ui';
import { formatScheduleTime, type FormatOptions } from '@/lib/format';

export interface RowPill {
  tone: PillTone;
  label: string;
  /** Show the clock icon (scheduled and throttled times). */
  clock: boolean;
  /** Extra explanation for hover / screen readers. */
  title?: string;
}

/** The status pill for one list row (frames 2–3). */
export function rowPill(item: EmailListItem, opts: FormatOptions = {}): RowPill {
  switch (item.status) {
    case 'SENT':
      return { tone: 'sent', label: 'Sent', clock: false };
    case 'FAILED':
      return { tone: 'failed', label: 'Failed', clock: false };
    case 'SENDING':
      return { tone: 'scheduled', label: 'Sending…', clock: false };
    case 'SCHEDULED': {
      const label = formatScheduleTime(item.scheduledAt, opts);
      return item.throttled
        ? {
            tone: 'throttled',
            label,
            clock: true,
            title: `Throttled: moved to a later window by the hourly limit (${item.deferCount}×)`,
          }
        : { tone: 'scheduled', label, clock: true };
    }
  }
}

export type FilterValue = EmailFilter | 'all';

/** The filter menu per tab (plan §13.2). */
export const TAB_FILTERS: Record<EmailTab, { value: FilterValue; label: string }[]> = {
  scheduled: [
    { value: 'all', label: 'All' },
    { value: 'throttled', label: 'Throttled' },
  ],
  sent: [
    { value: 'all', label: 'All' },
    { value: 'sent', label: 'Sent' },
    { value: 'failed', label: 'Failed' },
  ],
};

export const toStatus = (v: FilterValue): EmailFilter | undefined => (v === 'all' ? undefined : v);
