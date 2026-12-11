/** Time helpers. Everything is stored and computed in UTC epoch milliseconds. */

export const nowMs = (): number => Date.now();

/** Milliseconds from `from` until `target`, never negative (used for BullMQ `delay`). */
export const msUntil = (target: Date | number, from: number = nowMs()): number =>
  Math.max(0, (typeof target === 'number' ? target : target.getTime()) - from);

export const addMs = (date: Date, ms: number): Date => new Date(date.getTime() + ms);

/** Rejects with `onTimeout()` if `promise` doesn't settle within `ms`. The timer is always cleared. */
export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => Error = () => new Error(`timed out after ${ms}ms`),
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
