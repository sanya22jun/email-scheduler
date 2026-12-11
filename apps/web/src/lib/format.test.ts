import { describe, expect, it } from 'vitest';
import { formatScheduleTime, formatShortDateTime, toDateTimeLocalValue } from './format';

const utc = { timeZone: 'UTC', locale: 'en-US' };

describe('format', () => {
  it('scheduled pill: "Tue 9:15:12 AM"', () => {
    expect(formatScheduleTime('2026-12-08T09:15:12Z', utc)).toBe('Tue 9:15:12 AM');
    expect(formatScheduleTime('2026-12-08T21:05:03Z', utc)).toBe('Tue 9:05:03 PM');
  });

  it('detail header: "Nov 3, 10:23 AM"', () => {
    expect(formatShortDateTime('2026-11-03T10:23:59Z', utc)).toBe('Nov 3, 10:23 AM');
  });

  it('respects the time zone', () => {
    expect(formatScheduleTime('2026-12-08T09:15:12Z', { timeZone: 'Asia/Kolkata' })).toBe(
      'Tue 2:45:12 PM',
    );
  });

  it('datetime-local value in local time', () => {
    expect(toDateTimeLocalValue(new Date(2026, 11, 1, 9, 5))).toBe('2026-12-01T09:05');
  });
});
