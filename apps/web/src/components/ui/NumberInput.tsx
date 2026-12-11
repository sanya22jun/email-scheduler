import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export interface NumberInputProps extends Omit<ComponentProps<'input'>, 'type'> {
  invalid?: boolean;
}

/** The small "00" boxes for "Delay between 2 emails" and "Hourly Limit" (frames 5–7). */
export function NumberInput({
  invalid = false,
  placeholder = '00',
  className,
  ...props
}: NumberInputProps) {
  return (
    <input
      type="number"
      inputMode="numeric"
      placeholder={placeholder}
      aria-invalid={invalid || undefined}
      className={cn(
        'h-9 w-16 rounded-lg border border-line bg-surface px-2.5 text-sm text-ink outline-none',
        'placeholder:text-ink-faint focus:border-brand focus:ring-2 focus:ring-brand/20',
        'disabled:cursor-not-allowed disabled:opacity-60',
        invalid && 'border-failed-fg focus:border-failed-fg focus:ring-failed-fg/20',
        className,
      )}
      {...props}
    />
  );
}
