'use client';

import * as RadixPopover from '@radix-ui/react-popover';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export const Popover = RadixPopover.Root;
export const PopoverTrigger = RadixPopover.Trigger;
export const PopoverAnchor = RadixPopover.Anchor;
export const PopoverClose = RadixPopover.Close;

export type PopoverContentProps = ComponentProps<typeof RadixPopover.Content>;

/** White card with a soft shadow, e.g. the "Send Later" panel (frame 5). */
export function PopoverContent({
  className,
  align = 'end',
  sideOffset = 8,
  ...props
}: PopoverContentProps) {
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={12}
        className={cn(
          'z-50 w-72 rounded-xl border border-line bg-surface p-4 text-sm text-ink shadow-popover outline-none',
          className,
        )}
        {...props}
      />
    </RadixPopover.Portal>
  );
}
