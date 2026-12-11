import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Spinner } from './Spinner';

export type ButtonVariant = 'solid' | 'soft' | 'outline-pill' | 'ghost' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

const base =
  'inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap font-normal transition-colors ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ' +
  'disabled:pointer-events-none disabled:opacity-50';

const variants: Record<ButtonVariant, string> = {
  // "Login" (frame 1)
  solid: 'rounded-lg bg-brand text-white hover:bg-brand-strong',
  // "Login with Google" (frame 1)
  soft: 'rounded-lg bg-brand-soft text-ink hover:bg-brand-line/40',
  // "Compose", "Send", "Send Later", "Done"
  'outline-pill': 'rounded-full border border-brand-line bg-surface text-brand hover:bg-brand-soft',
  // "Cancel" in the Send Later popover
  ghost: 'rounded-lg text-ink hover:bg-field',
  // "Upload List"
  link: 'rounded-sm text-brand hover:underline underline-offset-2',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3.5 text-sm',
  md: 'h-9 px-4 text-sm',
  lg: 'h-11 px-5 text-sm',
};

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
}

/**
 * The button classes on their own, for links that must look like buttons
 * (e.g. "Connect Slack" navigates to the API instead of running a handler).
 */
export function buttonClasses({
  variant = 'solid',
  size = 'md',
  fullWidth,
  className,
}: ButtonStyleOptions = {}): string {
  // Links have no box: padding and height would misalign them with body text.
  const sizing = variant === 'link' ? 'h-auto px-0 text-sm' : sizes[size];
  return cn(base, variants[variant], sizing, fullWidth && 'w-full', className);
}

export interface ButtonProps
  extends Omit<ComponentProps<'button'>, 'children'>, ButtonStyleOptions {
  /** Shows a spinner, disables the button and sets aria-busy. */
  loading?: boolean;
  /** Icon before the label; replaced by the spinner while loading. */
  icon?: ReactNode;
  children?: ReactNode;
}

export function Button({
  variant,
  size,
  fullWidth,
  loading = false,
  icon,
  disabled,
  type = 'button',
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses({ variant, size, fullWidth, className })}
      {...props}
    >
      {loading ? <Spinner size={16} label={null} /> : icon}
      {children}
    </button>
  );
}
