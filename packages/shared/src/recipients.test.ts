import { describe, expect, it } from 'vitest';
import { normalizeEmail, normalizeRecipients } from './recipients.js';

describe('normalizeEmail', () => {
  it('trims and lowercases valid addresses', () => {
    expect(normalizeEmail('  Alice.Smith+tag@Example.COM ')).toBe('alice.smith+tag@example.com');
  });

  it.each([
    'plainaddress',
    '@example.com',
    'alice@',
    'alice@example',
    'alice@example.c',
    'alice smith@example.com',
    'alice@@example.com',
    'alice..smith@example.com',
    '"alice"@example.com',
    'Alice <alice@example.com>',
    'alice@example.com,bob@example.com',
    `${'a'.repeat(250)}@example.com`,
  ])('rejects %s', (raw) => {
    expect(normalizeEmail(raw)).toBeNull();
  });
});

describe('normalizeRecipients', () => {
  it('dedupes case-insensitively, keeps first-seen order, reports invalid and duplicates', () => {
    const result = normalizeRecipients([
      'b@example.com',
      'A@example.com',
      'not-an-email',
      'a@EXAMPLE.com',
      '   ',
      'b@example.com',
      'c@example.org',
    ]);
    expect(result).toEqual({
      valid: ['b@example.com', 'a@example.com', 'c@example.org'],
      invalid: ['not-an-email'],
      duplicates: 2,
    });
  });

  it('returns empty results for an empty list', () => {
    expect(normalizeRecipients([])).toEqual({ valid: [], invalid: [], duplicates: 0 });
  });
});
