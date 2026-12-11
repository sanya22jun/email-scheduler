import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';

export interface BasicAuthOptions {
  user: string;
  pass: string;
  realm: string;
}

// Hash first so both sides have the same length: timingSafeEqual needs equal-length buffers,
// and comparing digests leaks neither the secret's content nor its length.
const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

/** Parses `Authorization: Basic base64(user:pass)`. Returns null when absent or malformed. */
export function parseBasicAuth(header: string | undefined): { user: string; pass: string } | null {
  if (!header) return null;
  const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header);
  if (!match) return null;
  const decoded = Buffer.from(match[1]!, 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 0) return null;
  return { user: decoded.slice(0, colon), pass: decoded.slice(colon + 1) };
}

/** HTTP Basic auth with constant-time credential checks (plan: Bull Board protection). */
export function basicAuth(opts: BasicAuthOptions): RequestHandler {
  const challenge = `Basic realm="${opts.realm}", charset="UTF-8"`;
  return (req, res, next) => {
    const creds = parseBasicAuth(req.headers.authorization);
    // Evaluate both comparisons every time: no early exit that reveals which part was wrong.
    const userOk = safeEqual(creds?.user ?? '', opts.user);
    const passOk = safeEqual(creds?.pass ?? '', opts.pass);
    if (creds && userOk && passOk) return next();

    res
      .status(401)
      .set('WWW-Authenticate', challenge)
      .set('Cache-Control', 'no-store')
      .json({ error: { code: 'UNAUTHORIZED', message: 'Credentials required' } });
  };
}
