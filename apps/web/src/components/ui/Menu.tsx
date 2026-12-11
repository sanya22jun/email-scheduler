'use client';

import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export const Menu = RadixMenu.Root;
export const MenuTrigger = RadixMenu.Trigger;
export const MenuGroup = RadixMenu.Group;

/** Dropdown panel, e.g. the user menu (Slack, Logout) and the list filter. */
export function MenuContent({
  className,
  align = 'start',
  sideOffset = 6,
  ...props
}: ComponentProps<typeof RadixMenu.Content>) {
  return (
    <RadixMenu.Portal>
      <RadixMenu.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={12}
        className={cn(
          'z-50 min-w-48 rounded-xl border border-line bg-surface p-1 text-sm text-ink shadow-popover outline-none',
          className,
        )}
        {...props}
      />
    </RadixMenu.Portal>
  );
}

export function MenuItem({
  className,
  destructive = false,
  ...props
}: ComponentProps<typeof RadixMenu.Item> & { destructive?: boolean }) {
  return (
    <RadixMenu.Item
      className={cn(
        'flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 outline-none select-none [&_svg]:size-4',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        destructive
          ? 'text-failed-fg data-[highlighted]:bg-failed-bg'
          : 'text-ink-soft data-[highlighted]:bg-field data-[highlighted]:text-ink',
        className,
      )}
      {...props}
    />
  );
}

/** Single-choice item with a check mark, for filters (All / Sent / Failed). */
export function MenuRadioGroup(props: ComponentProps<typeof RadixMenu.RadioGroup>) {
  return <RadixMenu.RadioGroup {...props} />;
}

export function MenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof RadixMenu.RadioItem>) {
  return (
    <RadixMenu.RadioItem
      className={cn(
        'flex h-9 cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 text-ink-soft outline-none select-none',
        'data-[highlighted]:bg-field data-[highlighted]:text-ink data-[state=checked]:text-ink',
        className,
      )}
      {...props}
    >
      {children}
      <RadixMenu.ItemIndicator className="size-1.5 rounded-full bg-brand" />
    </RadixMenu.RadioItem>
  );
}

export function MenuLabel({ className, ...props }: ComponentProps<typeof RadixMenu.Label>) {
  return (
    <RadixMenu.Label
      className={cn(
        'px-2.5 pt-2 pb-1 text-[11px] tracking-wide text-ink-faint uppercase',
        className,
      )}
      {...props}
    />
  );
}

export function MenuSeparator({ className, ...props }: ComponentProps<typeof RadixMenu.Separator>) {
  return <RadixMenu.Separator className={cn('my-1 h-px bg-line', className)} {...props} />;
}
