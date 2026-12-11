import { describe, expect, it } from 'vitest';
import type { EmailListItem } from '@app/shared';
import { emptyCopy } from './emptyCopy';
import { rowPill, TAB_FILTERS, toStatus } from './rowPill';
import { tabCounts } from './useEmailStats';

const item = (over: Partial<EmailListItem> = {}): EmailListItem => ({
  id: 'e1',
  campaignId: 'c1',
  toAddress: 'john@example.com',
  subject: 'Meeting follow-up',
  snippet: 'Hi John',
  senderEmail: 'me@ethereal.email',
  status: 'SCHEDULED',
  plannedAt: '2026-11-03T09:00:00.000Z',
  scheduledAt: '2026-11-03T09:15:12.000Z',
  sentAt: null,
  failedAt: null,
  deferCount: 0,
  throttled: false,
  ...over,
});

const utc = { timeZone: 'UTC' };

describe('rowPill', () => {
  it('scheduled: orange pill with the clock and the slot time', () => {
    expect(rowPill(item(), utc)).toEqual({
      tone: 'scheduled',
      label: 'Tue 9:15:12 AM',
      clock: true,
    });
  });

  it('throttled: its own tone, the NEW slot time, and an explanation', () => {
    const pill = rowPill(
      item({ throttled: true, deferCount: 2, scheduledAt: '2026-11-03T10:00:00.000Z' }),
      utc,
    );
    expect(pill).toMatchObject({ tone: 'throttled', label: 'Tue 10:00:00 AM', clock: true });
    expect(pill.title).toContain('2×');
  });

  it('sending / sent / failed', () => {
    expect(rowPill(item({ status: 'SENDING' }))).toMatchObject({ label: 'Sending…', clock: false });
    expect(rowPill(item({ status: 'SENT' }))).toEqual({
      tone: 'sent',
      label: 'Sent',
      clock: false,
    });
    expect(rowPill(item({ status: 'FAILED' }))).toEqual({
      tone: 'failed',
      label: 'Failed',
      clock: false,
    });
  });
});

describe('filters', () => {
  it('each tab offers only the filters its API accepts', () => {
    expect(TAB_FILTERS.scheduled.map((f) => f.value)).toEqual(['all', 'throttled']);
    expect(TAB_FILTERS.sent.map((f) => f.value)).toEqual(['all', 'sent', 'failed']);
    expect(toStatus('all')).toBeUndefined();
    expect(toStatus('failed')).toBe('failed');
  });
});

describe('emptyCopy', () => {
  it('offers Compose only when nothing exists yet', () => {
    expect(emptyCopy('scheduled', 'all', '').cta).toBe('compose');
    expect(emptyCopy('sent', 'all', '  ').cta).toBe('compose');
  });

  it('a search with no hits offers to clear the search and quotes the query', () => {
    const copy = emptyCopy('sent', 'failed', ' acme ');
    expect(copy).toMatchObject({ title: 'No matches for “acme”', cta: 'clear-search' });
    expect(copy.description).toContain('Sent (failed)');
  });

  it('an empty filter offers to show all', () => {
    expect(emptyCopy('scheduled', 'throttled', '')).toMatchObject({
      title: 'No throttled emails',
      cta: 'clear-filter',
    });
    expect(emptyCopy('sent', 'failed', '').cta).toBe('clear-filter');
  });
});

describe('tabCounts', () => {
  it('Sent counts every row in the Sent tab (sent + failed)', () => {
    expect(tabCounts({ scheduled: 12, sent: 780, failed: 5 })).toEqual({
      scheduled: 12,
      sent: 785,
    });
  });
});
