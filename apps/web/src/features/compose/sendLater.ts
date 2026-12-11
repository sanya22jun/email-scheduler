import { formatShortDateTime, type FormatOptions } from '@/lib/format';

export interface SendLaterPreset {
  label: string;
  at: Date;
}

/** Tomorrow at a given local wall-clock time. */
function tomorrowAt(now: Date, hours: number, minutes = 0): Date {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(hours, minutes, 0, 0);
  return d;
}

/** The four presets from frame 5, in the viewer's local time. "Tomorrow" = same time tomorrow. */
export function sendLaterPresets(now: Date = new Date()): SendLaterPreset[] {
  const sameTime = new Date(now);
  sameTime.setDate(sameTime.getDate() + 1);
  sameTime.setSeconds(0, 0);
  return [
    { label: 'Tomorrow', at: sameTime },
    { label: 'Tomorrow, 10:00 AM', at: tomorrowAt(now, 10) },
    { label: 'Tomorrow, 11:00 AM', at: tomorrowAt(now, 11) },
    { label: 'Tomorrow, 3:00 PM', at: tomorrowAt(now, 15) },
  ];
}

/** `<input type="datetime-local">` value → Date (local time), or null when blank/invalid. */
export function fromDateTimeLocalValue(value: string): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Why a picked time can't be used, or null when it's fine. */
export function sendLaterError(at: Date | null, now: Date = new Date()): string | null {
  if (!at) return 'Pick a date and time';
  if (at.getTime() <= now.getTime()) return 'Pick a time in the future';
  return null;
}

/** Short label for the chosen time in the compose header, e.g. "Dec 13, 10:00 AM". */
export const sendLaterLabel = (at: Date, opts?: FormatOptions) => formatShortDateTime(at, opts);
