export interface PlanInput {
  count: number;
  /** Requested start; absent or in the past means "now". */
  startAt?: Date | undefined;
  delayMs: number;
  now: number;
}

/**
 * Pure planner (plan §6.1 step 4): plannedAt[i] = max(startAt, now) + i * delayMs.
 * The send-time throttle (Phase 7) may push individual emails later; this is the
 * user's intended schedule.
 */
export function planSchedule({ count, startAt, delayMs, now }: PlanInput): Date[] {
  if (!Number.isInteger(count) || count < 0)
    throw new RangeError('count must be a non-negative integer');
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError('delayMs must be >= 0');
  const base = Math.max(startAt?.getTime() ?? now, now);
  return Array.from({ length: count }, (_, i) => new Date(base + i * delayMs));
}
