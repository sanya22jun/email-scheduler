import { ChevronDown } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<ComponentProps<'select'>, 'children'> {
  options: readonly SelectOption[];
  /** Shown as a disabled first option when no value is selected. */
  placeholder?: string;
  wrapperClassName?: string;
}

/**
 * The "From" sender picker (frames 5–7): a grey pill with a chevron. A native <select>,
 * so keyboard and screen-reader behaviour comes for free.
 */
export function Select({
  options,
  placeholder,
  wrapperClassName,
  className,
  ...props
}: SelectProps) {
  return (
    <div className={cn('relative inline-flex', wrapperClassName)}>
      <select
        className={cn(
          'h-9 cursor-pointer appearance-none rounded-lg bg-field pr-8 pl-2.5 text-sm text-ink outline-none',
          'focus-visible:ring-2 focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:opacity-60',
          className,
        )}
        {...props}
      >
        {placeholder !== undefined ? (
          <option value="" disabled>
            {placeholder}
          </option>
        ) : null}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={16}
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-ink-muted"
      />
    </div>
  );
}
