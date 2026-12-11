import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type PillTone = 'scheduled' | 'sent' | 'failed' | 'throttled' | 'neutral' | 'brand';

const tones: Record<PillTone, string> = {
  scheduled: 'border-scheduled-line bg-scheduled-bg text-scheduled-fg',
  sent: 'border-transparent bg-sent-bg text-sent-fg',
  failed: 'border-failed-line bg-failed-bg text-failed-fg',
  throttled: 'border-throttled-line bg-throttled-bg text-throttled-fg',
  neutral: 'border-line bg-surface text-ink-soft',
  // Recipient chips in the To row (frame 7)
  brand: 'border-brand-line bg-brand-soft text-ink',
};

export interface PillProps extends Omit<ComponentProps<'span'>, 'children'> {
  tone?: PillTone;
  /** Leading icon, e.g. the clock on scheduled times. */
  icon?: ReactNode;
  children: ReactNode;
}

export function Pill({ tone = 'neutral', icon, className, children, ...props }: PillProps) {
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs leading-none whitespace-nowrap',
        '[&_svg]:size-3.5 [&_svg]:shrink-0',
        tones[tone],
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </span>
  );
}
