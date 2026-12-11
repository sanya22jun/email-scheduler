import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Spinner } from './Spinner';
import { Tooltip } from './Tooltip';

export type IconButtonSize = 'sm' | 'md';

const sizes: Record<IconButtonSize, string> = {
  sm: 'size-7 [&_svg]:size-4',
  md: 'size-9 [&_svg]:size-[18px]',
};

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children' | 'aria-label'> {
  /** Accessible name. Also the tooltip text unless `tooltip` is given. */
  label: string;
  icon: ReactNode;
  size?: IconButtonSize;
  /** Tooltip text; false hides it. Defaults to `label`. */
  tooltip?: ReactNode | false;
  /** Brand colour for the icon (e.g. the clock once a send time is picked). */
  active?: boolean;
  loading?: boolean;
}

/** Toolbar icons: filter, refresh, star, archive, paperclip, clock, back arrow. */
export function IconButton({
  label,
  icon,
  size = 'md',
  tooltip,
  active = false,
  loading = false,
  disabled,
  type = 'button',
  className,
  ...props
}: IconButtonProps) {
  const button = (
    <button
      type={type}
      aria-label={label}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        'disabled:pointer-events-none disabled:opacity-40',
        active ? 'text-brand hover:bg-brand-soft' : 'text-ink-muted hover:bg-field hover:text-ink',
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading ? <Spinner label={null} /> : icon}
    </button>
  );

  const tip = tooltip === undefined ? label : tooltip;
  if (tip === false) return button;
  // Disabled buttons swallow no pointer events, so the span carries the hover/focus.
  return (
    <Tooltip content={tip}>
      {disabled ? (
        <span tabIndex={0} className="inline-flex rounded-full">
          {button}
        </span>
      ) : (
        button
      )}
    </Tooltip>
  );
}
