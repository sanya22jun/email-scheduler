/**
 * Recipient normalisation shared by the server (authoritative) and the web lead parser,
 * so "N email addresses detected" in the UI matches what the API accepts.
 */

/** RFC-ish: local@domain.tld, no spaces, angle brackets, quotes or separators. */
export const EMAIL_REGEX =
  /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@<>()[\]\\,;:"'.]{2,}$/;

/** Max length of an email address (RFC 5321 path limit). */
export const EMAIL_MAX_LENGTH = 254;

export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > EMAIL_MAX_LENGTH) return null;
  if (email.includes('..')) return null;
  return EMAIL_REGEX.test(email) ? email : null;
}

export interface NormalizedRecipients {
  /** Valid, lowercased, de-duplicated, in first-seen order. */
  valid: string[];
  /** Original strings that are not valid addresses (blank entries are ignored). */
  invalid: string[];
  /** How many valid entries were dropped as repeats. */
  duplicates: number;
}

export function normalizeRecipients(raw: readonly string[]): NormalizedRecipients {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  let duplicates = 0;
  for (const entry of raw) {
    if (entry.trim() === '') continue;
    const email = normalizeEmail(entry);
    if (!email) invalid.push(entry);
    else if (seen.has(email)) duplicates += 1;
    else {
      seen.add(email);
      valid.push(email);
    }
  }
  return { valid, invalid, duplicates };
}
