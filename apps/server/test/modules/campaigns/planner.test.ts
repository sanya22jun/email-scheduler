import { describe, expect, it } from 'vitest';
import { planSchedule } from '../../../src/modules/campaigns/planner.js';

const now = Date.UTC(2026, 11, 11, 9, 0, 0);
const iso = (d: Date) => d.toISOString();

describe('planSchedule', () => {
  it('starts now when no start time is given', () => {
    expect(planSchedule({ count: 3, delayMs: 5000, now }).map(iso)).toEqual([
      '2026-12-11T09:00:00.000Z',
      '2026-12-11T09:00:05.000Z',
      '2026-12-11T09:00:10.000Z',
    ]);
  });

  it('uses a future start time', () => {
    const startAt = new Date(now + 60_000);
    expect(planSchedule({ count: 2, startAt, delayMs: 1000, now }).map(iso)).toEqual([
      '2026-12-11T09:01:00.000Z',
      '2026-12-11T09:01:01.000Z',
    ]);
  });

  it('clamps a start time in the past to now', () => {
    const startAt = new Date(now - 3_600_000);
    expect(planSchedule({ count: 2, startAt, delayMs: 1000, now }).map(iso)).toEqual([
      '2026-12-11T09:00:00.000Z',
      '2026-12-11T09:00:01.000Z',
    ]);
  });

  it('gives every email the same time when delay is 0 (the throttle spaces them later)', () => {
    const times = planSchedule({ count: 4, delayMs: 0, now }).map((d) => d.getTime());
    expect(new Set(times)).toEqual(new Set([now]));
  });

  it('handles large lists exactly (5000 recipients, 3600 s apart)', () => {
    const plan = planSchedule({ count: 5000, delayMs: 3_600_000, now });
    expect(plan).toHaveLength(5000);
    expect(plan[0]!.getTime()).toBe(now);
    expect(plan[4999]!.getTime()).toBe(now + 4999 * 3_600_000);
    for (let i = 1; i < plan.length; i++) {
      expect(plan[i]!.getTime() - plan[i - 1]!.getTime()).toBe(3_600_000);
    }
  });

  it('returns an empty plan for 0 recipients and rejects bad input', () => {
    expect(planSchedule({ count: 0, delayMs: 1000, now })).toEqual([]);
    expect(() => planSchedule({ count: -1, delayMs: 0, now })).toThrow(RangeError);
    expect(() => planSchedule({ count: 1, delayMs: -5, now })).toThrow(RangeError);
  });
});
