import { SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { createSessionService } from '../../../src/modules/auth/session.js';

const secret = 'a'.repeat(40);
const userId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

function service(nowMs = Date.UTC(2026, 0, 1), ttlSeconds = 7 * 24 * 3600) {
  return createSessionService({
    secret,
    ttlSeconds,
    secureCookies: false,
    now: () => new Date(nowMs),
  });
}

describe('session tokens', () => {
  it('round-trips the user id', async () => {
    const s = service();
    expect(await s.verify(await s.sign(userId))).toBe(userId);
  });

  it('is an HS256 JWT with sub, iat and a 7-day exp', async () => {
    const token = await service().sign(userId);
    const [header, payload] = token
      .split('.')
      .slice(0, 2)
      .map((p) => JSON.parse(Buffer.from(p, 'base64url').toString()));
    expect(header.alg).toBe('HS256');
    expect(payload.sub).toBe(userId);
    expect(payload.exp - payload.iat).toBe(7 * 24 * 3600);
  });

  it('accepts a token just before expiry', async () => {
    const issuedAt = Date.UTC(2026, 0, 1);
    const token = await service(issuedAt, 60).sign(userId);
    expect(await service(issuedAt + 59_000, 60).verify(token)).toBe(userId);
  });

  it('rejects an expired token', async () => {
    const issuedAt = Date.UTC(2026, 0, 1);
    const token = await service(issuedAt, 60).sign(userId);
    expect(await service(issuedAt + 61_000, 60).verify(token)).toBeNull();
  });

  it('rejects a token with a tampered payload', async () => {
    const token = await service().sign(userId);
    const [h, p, sig] = token.split('.') as [string, string, string];
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    payload.sub = 'someone-else';
    const forged = [h, Buffer.from(JSON.stringify(payload)).toString('base64url'), sig].join('.');
    expect(await service().verify(forged)).toBeNull();
  });

  it('rejects a token with a tampered signature', async () => {
    const token = await service().sign(userId);
    const last = token.at(-1) === 'A' ? 'B' : 'A';
    expect(await service().verify(token.slice(0, -1) + last)).toBeNull();
  });

  it('rejects a token signed with another secret', async () => {
    const other = createSessionService({
      secret: 'b'.repeat(40),
      ttlSeconds: 3600,
      secureCookies: false,
      now: () => new Date(Date.UTC(2026, 0, 1)),
    });
    expect(await service().verify(await other.sign(userId))).toBeNull();
  });

  it('rejects an unsigned (alg: none) token', async () => {
    const token = new UnsecuredJWT({ sub: userId })
      .setIssuer('email-scheduler')
      .setAudience('session')
      .setIssuedAt()
      .setExpirationTime('1h')
      .encode();
    expect(await service(Date.now()).verify(token)).toBeNull();
  });

  it('rejects a correctly signed token meant for another purpose (audience)', async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer('email-scheduler')
      .setAudience('slack-oauth-state')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(secret));
    expect(await service(Date.now()).verify(token)).toBeNull();
  });

  it('returns null for missing or garbage tokens', async () => {
    expect(await service().verify(undefined)).toBeNull();
    expect(await service().verify('')).toBeNull();
    expect(await service().verify('not.a.jwt')).toBeNull();
  });
});

describe('session cookie options', () => {
  it('is httpOnly, lax, path=/, maxAge = ttl', () => {
    expect(service(Date.now(), 600).cookieOptions()).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/',
      maxAge: 600_000,
    });
  });

  it('is secure when configured for production', () => {
    const s = createSessionService({ secret, ttlSeconds: 60, secureCookies: true });
    expect(s.cookieOptions().secure).toBe(true);
    expect(s.clearCookieOptions().secure).toBe(true);
  });
});
