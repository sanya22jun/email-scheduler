'use client';

import * as RadixTooltip from '@radix-ui/react-tooltip';
import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface TooltipProps {
  content: ReactNode;
  /**
   * One focusable element. A disabled <button> gets no pointer events, so wrap it in a
   * <span tabIndex={0}> for its tooltip to show (IconButton does this for you).
   */
  children: ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}

/** Needs the TooltipProvider that app/providers.tsx mounts. */
export function Tooltip({ content, children, side = 'bottom', className }: TooltipProps) {
  return (
    <RadixTooltip.Root>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          sideOffset={6}
          className={cn(
            'z-50 rounded-md bg-ink px-2 py-1 text-xs text-white shadow-popover',
            className,
          )}
        >
          {content}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
