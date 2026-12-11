import Papa from 'papaparse';
import { normalizeEmail } from '@app/shared';

export interface ParsedLeads {
  /** Valid addresses, lower-cased, de-duplicated (case-insensitive), in file order. */
  valid: string[];
  /** Cells that tried to be an address (contain "@") but aren't valid. */
  invalidCount: number;
  /** Valid addresses dropped because they appeared earlier in the file. */
  duplicateCount: number;
}

export type LeadFileKind = 'csv' | 'txt';

/** Splits a cell like `"Jane Doe <jane@x.io>; bob@y.io"` into candidate tokens. */
const TOKEN_SPLIT = /[\s,;<>()[\]"'|]+/;

/** Every token with an "@" in it; names, headers and blank cells are not candidates. */
function candidatesIn(cell: string): string[] {
  return cell.split(TOKEN_SPLIT).filter((t) => t.includes('@'));
}

function collect(cells: Iterable<string>): ParsedLeads {
  const seen = new Set<string>();
  const valid: string[] = [];
  let invalidCount = 0;
  let duplicateCount = 0;
  for (const cell of cells) {
    for (const token of candidatesIn(cell)) {
      const email = normalizeEmail(token.replace(/^mailto:/i, '').replace(/[.]+$/, ''));
      if (!email) invalidCount += 1;
      else if (seen.has(email)) duplicateCount += 1;
      else {
        seen.add(email);
        valid.push(email);
      }
    }
  }
  return { valid, invalidCount, duplicateCount };
}

function* csvCells(text: string): Generator<string> {
  // No header handling needed: header cells ("email", "Name") contain no "@" and are skipped.
  const { data } = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  for (const row of data) for (const cell of row) if (typeof cell === 'string') yield cell;
}

/**
 * Pulls email addresses out of an uploaded lead list (plan §13.2): any column of a CSV, or any
 * whitespace/comma/semicolon separated token of a text file. Pure, so it is unit-tested.
 */
export function parseLeads(text: string, kind: LeadFileKind): ParsedLeads {
  const body = text.replace(/^﻿/, ''); // Excel's UTF-8 BOM
  return collect(kind === 'csv' ? csvCells(body) : body.split(/\r?\n/));
}

/** Addresses typed or pasted into the To field (same rules as a .txt file). */
export const parseTyped = (text: string): ParsedLeads => parseLeads(text, 'txt');

/** File kind from its name, or null when it isn't a supported lead list. */
export function leadFileKind(fileName: string): LeadFileKind | null {
  const ext = fileName.toLowerCase().split('.').pop();
  return ext === 'csv' ? 'csv' : ext === 'txt' ? 'txt' : null;
}
