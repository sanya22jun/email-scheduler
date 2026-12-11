import { describe, expect, it } from 'vitest';
import { fromDateTimeLocalValue, sendLaterError, sendLaterPresets } from './sendLater';
import { serverFieldErrors, validateCompose, type ComposeValues } from './validateCompose';

const NOW = new Date(2026, 11, 12, 14, 37, 21); // Sat Dec 12 2026, 2:37:21 PM local

const values = (over: Partial<ComposeValues> = {}): ComposeValues => ({
  senderId: '9e36f3e2-9814-4140-af24-e1d51d9c3c1d',
  recipients: ['a@x.io', 'b@x.io'],
  subject: 'Hello',
  delaySeconds: '2',
  hourlyLimit: '100',
  bodyHtml: '<p>Hi</p>',
  sendAt: null,
  ...over,
});

describe('sendLaterPresets', () => {
  it('gives same time tomorrow and three fixed times tomorrow, local time', () => {
    const [same, ten, eleven, three] = sendLaterPresets(NOW);
    expect(same!.label).toBe('Tomorrow');
    expect(same!.at).toEqual(new Date(2026, 11, 13, 14, 37, 0));
    expect(ten!.at).toEqual(new Date(2026, 11, 13, 10, 0, 0));
    expect(eleven!.at).toEqual(new Date(2026, 11, 13, 11, 0, 0));
    expect(three!).toMatchObject({ label: 'Tomorrow, 3:00 PM', at: new Date(2026, 11, 13, 15, 0) });
  });

  it('rolls over month ends', () => {
    expect(sendLaterPresets(new Date(2026, 11, 31, 9))[1]!.at).toEqual(new Date(2027, 0, 1, 10));
  });
});

describe('send later input', () => {
  it('parses datetime-local values as local time', () => {
    expect(fromDateTimeLocalValue('2026-12-13T10:30')).toEqual(new Date(2026, 11, 13, 10, 30));
    expect(fromDateTimeLocalValue('')).toBeNull();
    expect(fromDateTimeLocalValue('nope')).toBeNull();
  });

  it('only accepts a future time', () => {
    expect(sendLaterError(null, NOW)).toBe('Pick a date and time');
    expect(sendLaterError(new Date(NOW.getTime() - 1000), NOW)).toBe('Pick a time in the future');
    expect(sendLaterError(new Date(NOW.getTime() + 60_000), NOW)).toBeNull();
  });
});

describe('validateCompose', () => {
  it('builds the API request; no startAt means send now', () => {
    const res = validateCompose(values(), NOW);
    expect(res).toEqual({
      ok: true,
      request: {
        senderId: '9e36f3e2-9814-4140-af24-e1d51d9c3c1d',
        subject: 'Hello',
        bodyHtml: '<p>Hi</p>',
        delaySeconds: 2,
        hourlyLimit: 100,
        recipients: ['a@x.io', 'b@x.io'],
      },
    });
  });

  it('sends a picked time as ISO startAt', () => {
    const at = new Date(2026, 11, 13, 10, 0);
    const res = validateCompose(values({ sendAt: at }), NOW);
    expect(res.ok && res.request.startAt).toBe(at.toISOString());
  });

  it('blank number boxes are required, and 0 is a valid delay', () => {
    expect(validateCompose(values({ delaySeconds: '', hourlyLimit: ' ' }), NOW)).toEqual({
      ok: false,
      errors: { delaySeconds: 'Required', hourlyLimit: 'Required' },
    });
    expect(validateCompose(values({ delaySeconds: '0' }), NOW).ok).toBe(true);
  });

  it('flags every invalid field with a readable message', () => {
    const res = validateCompose(
      values({
        senderId: '',
        recipients: [],
        subject: '   ',
        delaySeconds: '3601',
        hourlyLimit: '0',
        sendAt: new Date(NOW.getTime() - 1),
      }),
      NOW,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(Object.keys(res.errors).sort()).toEqual(
      ['delaySeconds', 'hourlyLimit', 'recipients', 'sendAt', 'senderId', 'subject'].sort(),
    );
    expect(res.errors.hourlyLimit).toContain('1–10,000');
  });

  it('rejects decimals and junk in the number boxes', () => {
    const res = validateCompose(values({ delaySeconds: '1.5', hourlyLimit: '12abc' }), NOW);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(Object.keys(res.errors).sort()).toEqual(['delaySeconds', 'hourlyLimit']);
  });
});

describe('serverFieldErrors', () => {
  it('maps API paths onto fields (startAt → the send time) and ignores the rest', () => {
    expect(
      serverFieldErrors([
        { path: 'subject', message: 'Too long' },
        { path: 'recipients.3', message: 'Bad address' },
        { path: 'startAt', message: 'Invalid datetime' },
        { path: 'unknown', message: 'x' },
      ]),
    ).toEqual({ subject: 'Too long', recipients: 'Bad address', sendAt: 'Invalid datetime' });
    expect(serverFieldErrors(null)).toEqual({});
  });
});
