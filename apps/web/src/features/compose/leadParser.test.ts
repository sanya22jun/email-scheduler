import { describe, expect, it } from 'vitest';
import { leadFileKind, parseLeads, parseTyped } from './leadParser';

describe('parseLeads (csv)', () => {
  it('takes emails from any column, skipping headers, names and blank lines', () => {
    const csv = [
      'Name,Company,Email,Phone',
      'Jane Doe,Acme,jane@acme.com,555-0100',
      '',
      'Bob,"Globex, Inc.",bob@globex.io,',
      ',,,',
      'Ops team,,ops@initech.test,',
    ].join('\r\n');
    expect(parseLeads(csv, 'csv')).toEqual({
      valid: ['jane@acme.com', 'bob@globex.io', 'ops@initech.test'],
      invalidCount: 0,
      duplicateCount: 0,
    });
  });

  it('de-duplicates case-insensitively and keeps first-seen order', () => {
    const csv = 'email\nJohn@Example.com\nmary@example.com\njohn@example.COM\n MARY@example.com ';
    expect(parseLeads(csv, 'csv')).toEqual({
      valid: ['john@example.com', 'mary@example.com'],
      invalidCount: 0,
      duplicateCount: 2,
    });
  });

  it('finds addresses in any column, several per cell and in "Name <addr>" form', () => {
    const csv =
      'primary,secondary\n"Jane <jane@acme.com>","cc: a@x.io; b@y.io"\nmailto:c@z.io,"d@w.io."';
    expect(parseLeads(csv, 'csv').valid).toEqual([
      'jane@acme.com',
      'a@x.io',
      'b@y.io',
      'c@z.io',
      'd@w.io',
    ]);
  });

  it('counts broken addresses as invalid but ignores cells without "@"', () => {
    const csv =
      'email,notes\nnot-an-email,call later\nbroken@,x\n@nodomain.com,\na@b,\nok@fine.io,';
    expect(parseLeads(csv, 'csv')).toEqual({
      valid: ['ok@fine.io'],
      invalidCount: 3,
      duplicateCount: 0,
    });
  });

  it('strips an Excel BOM and handles semicolons inside quoted cells', () => {
    const csv = '﻿email\n"x@one.io;y@two.io"';
    expect(parseLeads(csv, 'csv').valid).toEqual(['x@one.io', 'y@two.io']);
  });

  it('an empty or header-only file has nothing', () => {
    expect(parseLeads('', 'csv')).toEqual({ valid: [], invalidCount: 0, duplicateCount: 0 });
    expect(parseLeads('email\n', 'csv').valid).toEqual([]);
  });
});

describe('parseLeads (txt) and typed input', () => {
  it('splits on newlines, commas, semicolons and spaces', () => {
    const txt = 'a@x.io, b@x.io;c@x.io\n\n  d@x.io e@x.io\r\nA@X.IO';
    expect(parseLeads(txt, 'txt')).toEqual({
      valid: ['a@x.io', 'b@x.io', 'c@x.io', 'd@x.io', 'e@x.io'],
      invalidCount: 0,
      duplicateCount: 1,
    });
  });

  it('typed text follows the same rules', () => {
    expect(parseTyped('tame@jmail.com, lame@jmail.com nope@')).toEqual({
      valid: ['tame@jmail.com', 'lame@jmail.com'],
      invalidCount: 1,
      duplicateCount: 0,
    });
  });
});

describe('leadFileKind', () => {
  it('accepts .csv and .txt only', () => {
    expect(leadFileKind('Leads.CSV')).toBe('csv');
    expect(leadFileKind('list.txt')).toBe('txt');
    expect(leadFileKind('leads.xlsx')).toBeNull();
    expect(leadFileKind('noext')).toBeNull();
  });
});
