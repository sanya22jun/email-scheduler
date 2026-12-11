/**
 * Date formatting for the UI (plan §13.1), always in the viewer's local time zone.
 * Pure functions with an optional time zone so they're testable.
 */

export interface FormatOptions {
  timeZone?: string;
  locale?: string;
}

const toDate = (value: Date | string) => (value instanceof Date ? value : new Date(value));

/** Scheduled pill: "Tue 9:15:12 AM". */
export function formatScheduleTime(value: Date | string, opts: FormatOptions = {}): string {
  const d = toDate(value);
  const weekday = d.toLocaleDateString(opts.locale ?? 'en-US', {
    weekday: 'short',
    timeZone: opts.timeZone,
  });
  const time = d.toLocaleTimeString(opts.locale ?? 'en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZone: opts.timeZone,
  });
  return `${weekday} ${time}`;
}

/** Email detail header: "Nov 3, 10:23 AM". */
export function formatShortDateTime(value: Date | string, opts: FormatOptions = {}): string {
  const d = toDate(value);
  const date = d.toLocaleDateString(opts.locale ?? 'en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: opts.timeZone,
  });
  const time = d.toLocaleTimeString(opts.locale ?? 'en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: opts.timeZone,
  });
  return `${date}, ${time}`;
}

/** Value for <input type="datetime-local"> ("2026-12-11T15:30") in local time. */
export function toDateTimeLocalValue(value: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` +
    `T${pad(value.getHours())}:${pad(value.getMinutes())}`
  );
}
