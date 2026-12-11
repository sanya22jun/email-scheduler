import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  /** Usually a Button, e.g. "Compose" or "Try again". */
  action?: ReactNode;
  className?: string;
}

/** Centered message for empty lists, no search hits and error states. */
export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn('flex flex-col items-center justify-center px-6 py-16 text-center', className)}
    >
      {icon ? (
        <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-field text-ink-muted [&_svg]:size-6">
          {icon}
        </div>
      ) : null}
      <h2 className="text-base font-medium text-ink">{title}</h2>
      {description ? <p className="mt-1 max-w-sm text-sm text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
