import { describe, expect, it } from 'vitest';
import { authRedirectFor } from './authRoutes';

describe('authRedirectFor', () => {
  it.each(['/', '/scheduled', '/sent', '/compose', '/emails/abc'])(
    'sends %s to /login without a session',
    (path) => {
      expect(authRedirectFor(path, false)).toBe('/login');
      expect(authRedirectFor(path, true)).toBeNull();
    },
  );

  it('sends a signed-in user from /login to /scheduled, and lets everyone else in', () => {
    expect(authRedirectFor('/login', true)).toBe('/scheduled');
    expect(authRedirectFor('/login', false)).toBeNull();
  });

  it('leaves public pages alone and does not match look-alike prefixes', () => {
    expect(authRedirectFor('/favicon-check', false)).toBeNull();
    expect(authRedirectFor('/sentinel', false)).toBeNull();
    expect(authRedirectFor('/emailsx', false)).toBeNull();
  });
});
