import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type InputVariant = 'filled' | 'underline' | 'search';

const wrapperVariants: Record<InputVariant, string> = {
  // "Email ID" / "Password" (frame 1)
  filled: 'h-11 rounded-lg bg-field px-4 focus-within:ring-2 focus-within:ring-brand/30',
  // "To" / "Subject" rows in compose (frames 5–7)
  underline: 'h-10 border-b border-line focus-within:border-brand',
  // List toolbar search (frames 2–3)
  search: 'h-9 rounded-full bg-field px-3.5 focus-within:ring-2 focus-within:ring-brand/30',
};

export interface InputProps extends ComponentProps<'input'> {
  variant?: InputVariant;
  /** Icon or text before the field, e.g. the search magnifier. */
  leading?: ReactNode;
  /** Content after the field, e.g. "Upload List" or a clear button. */
  trailing?: ReactNode;
  invalid?: boolean;
  /** Classes for the outer wrapper (layout); `className` styles the <input>. */
  wrapperClassName?: string;
}

export function Input({
  variant = 'filled',
  leading,
  trailing,
  invalid = false,
  wrapperClassName,
  className,
  ...props
}: InputProps) {
  return (
    <div
      className={cn(
        'flex w-full items-center gap-2 text-sm transition-[box-shadow,border-color]',
        wrapperVariants[variant],
        invalid &&
          (variant === 'underline'
            ? 'border-failed-fg'
            : 'ring-2 ring-failed-fg/30 focus-within:ring-failed-fg/40'),
        wrapperClassName,
      )}
    >
      {leading ? (
        <span className="flex shrink-0 text-ink-faint [&_svg]:size-4">{leading}</span>
      ) : null}
      <input
        aria-invalid={invalid || undefined}
        className={cn(
          'h-full min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-faint',
          'disabled:cursor-not-allowed disabled:opacity-60',
          className,
        )}
        {...props}
      />
      {trailing ? <span className="flex shrink-0 items-center">{trailing}</span> : null}
    </div>
  );
}
