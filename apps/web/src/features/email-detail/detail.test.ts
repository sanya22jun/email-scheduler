import { describe, expect, it } from 'vitest';
import type { EmailDetail } from '@app/shared';
import { backHrefFor, headlineDate, shortId } from './EmailDetailView';

const base = {
  scheduledAt: '2026-12-12T10:00:00.000Z',
  sentAt: null,
  failedAt: null,
} as Pick<EmailDetail, 'scheduledAt' | 'sentAt' | 'failedAt'>;

describe('email detail helpers', () => {
  it('shortId is the first 8 hex digits, upper-cased', () => {
    expect(shortId('dc507bde-b313-4484-8507-78944c0cef66')).toBe('#DC507BDE');
  });

  it('back goes to the tab the email lives in', () => {
    expect(backHrefFor('SCHEDULED')).toBe('/scheduled');
    expect(backHrefFor('SENDING')).toBe('/scheduled');
    expect(backHrefFor('SENT')).toBe('/sent');
    expect(backHrefFor('FAILED')).toBe('/sent');
    expect(backHrefFor(undefined)).toBe('/scheduled');
  });

  it('the headline date is when it was sent/failed, else when it will send', () => {
    expect(headlineDate(base as EmailDetail)).toBe(base.scheduledAt);
    expect(headlineDate({ ...base, sentAt: '2026-12-12T10:00:02.000Z' } as EmailDetail)).toBe(
      '2026-12-12T10:00:02.000Z',
    );
    expect(headlineDate({ ...base, failedAt: '2026-12-12T10:01:00.000Z' } as EmailDetail)).toBe(
      '2026-12-12T10:01:00.000Z',
    );
  });
});
