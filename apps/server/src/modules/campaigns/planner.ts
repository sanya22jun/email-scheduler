export interface PlanInput {
  count: number;
  /** Requested start; absent or in the past means "now". */
  startAt?: Date | undefined;
  delayMs: number;
  now: number;
}

/**
 * plannedAt[i] = max(startAt, now) + i * delayMs: the user's intended schedule. The
 * send-time throttle may still push individual emails later.
 */
export function planSchedule({ count, startAt, delayMs, now }: PlanInput): Date[] {
  if (!Number.isInteger(count) || count < 0)
    throw new RangeError('count must be a non-negative integer');
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError('delayMs must be >= 0');
  const base = Math.max(startAt?.getTime() ?? now, now);
  return Array.from({ length: count }, (_, i) => new Date(base + i * delayMs));
}
