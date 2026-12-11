/** Name of the session cookie the API sets (apps/server modules/auth/session.ts). */
export const SESSION_COOKIE = 'sid';

export const LOGIN_PATH = '/login';
export const HOME_PATH = '/scheduled';

/** Pages that need a session. Everything else (/login, /dev/ui, assets) is public. */
const APP_PREFIXES = ['/scheduled', '/sent', '/compose', '/emails'];

const isAppPath = (pathname: string) =>
  pathname === '/' || APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * Where middleware should send a request, or null to let it through. Only the cookie's
 * presence is checked here; the API verifies it, clears a bad one and answers 401, and
 * lib/api.ts then sends the browser to /login (which is safe: the cookie is gone by then).
 */
export function authRedirectFor(pathname: string, hasSession: boolean): string | null {
  if (pathname === LOGIN_PATH) return hasSession ? HOME_PATH : null;
  if (isAppPath(pathname) && !hasSession) return LOGIN_PATH;
  return null;
}
