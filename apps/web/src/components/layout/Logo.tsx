import { cn } from '@/lib/cn';

/** "ONB" wordmark in the pixel display font (Silkscreen), as in frames 2–3. */
export function Logo({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'font-display text-[28px] leading-none font-normal tracking-tight text-ink select-none',
        className,
      )}
    >
      ONB
    </span>
  );
}
