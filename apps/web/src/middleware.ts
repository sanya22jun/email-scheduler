import { NextResponse, type NextRequest } from 'next/server';
import { authRedirectFor, SESSION_COOKIE } from '@/lib/authRoutes';

export function middleware(req: NextRequest) {
  const target = authRedirectFor(req.nextUrl.pathname, req.cookies.has(SESSION_COOKIE));
  if (!target) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = target;
  url.search = '';
  return NextResponse.redirect(url);
}

export const config = {
  // Pages only: the /api proxy, Next internals and static files skip the middleware.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\.[\\w]+$).*)'],
};
