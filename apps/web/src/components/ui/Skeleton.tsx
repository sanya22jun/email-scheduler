import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

/** Grey placeholder block; size it with className (e.g. "h-4 w-40"). */
export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      aria-hidden
      className={cn('animate-pulse rounded-md bg-line-soft', className)}
      {...props}
    />
  );
}
