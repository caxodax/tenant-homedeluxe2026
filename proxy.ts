// proxy.ts — Proxy multi-tenant y Anillo Perimetral de Seguridad Next.js 16
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { buildAppCsp, validateCsrfMutationRequest } from '@/lib/security/csrf';
import { sanitizeNextPath } from '@/lib/auth/safe-redirect';

const RESERVED_SUBDOMAINS = new Set(['www', 'app', 'platform']);
const SUPABASE_AUTH_COOKIE_REGEX = /^sb-.*-auth-token(\.\d+)?$/;

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith('/api/')) {
    const csrf = validateCsrfMutationRequest(request);
    if (!csrf.ok) {
      return NextResponse.json(
        { error: csrf.error },
        { status: csrf.status, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    return NextResponse.next();
  }

  // 1. Resolver primero si la petición entra por subdominio (ej. tienda.marketos.app/admin)
  let subdomainSlug: string | null = null;
  if (!pathname.startsWith('/t/')) {
    const host = request.headers.get('host') || '';
    const hostWithoutPort = host.split(':')[0].toLowerCase();
    const subdomainMatch = hostWithoutPort.match(/^([a-z0-9-]+)\.(marketos\.app|localhost)$/);
    if (subdomainMatch && !RESERVED_SUBDOMAINS.has(subdomainMatch[1])) {
      subdomainSlug = subdomainMatch[1];
    }
  }

  const effectivePathname = subdomainSlug
    ? `/t/${subdomainSlug}${pathname === '/' ? '' : pathname}`
    : pathname;
  const effectivePathWithSearch = `${effectivePathname}${request.nextUrl.search}`;

  const isStrictPrivateSurface =
    /^\/t\/([a-z0-9_-]+)\/(admin|pos)(\/.*)?$/i.test(effectivePathname) ||
    /^(?:\/t\/[a-z0-9_-]+)?\/login\/?$/i.test(effectivePathname);

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const dynamicCsp = buildAppCsp(process.env.NODE_ENV === 'production', {
    nonce,
    frameAncestors: isStrictPrivateSurface ? "'none'" : "'self'",
  });

  const stampStrictHeaders = (res: NextResponse) => {
    res.headers.set('Content-Security-Policy', dynamicCsp);
    if (isStrictPrivateSurface) {
      res.headers.set('X-Frame-Options', 'DENY');
      res.headers.set('Cache-Control', 'private, no-store, max-age=0');
    }
    return res;
  };

  // 2. Anillo Perimetral 1: Bloqueo en el Edge de rutas privadas (/admin y /pos) en ruta directa Y subdominio
  const protectedTenantMatch = effectivePathname.match(/^\/t\/([a-z0-9_-]+)\/(admin|pos)(\/.*)?$/i);
  if (protectedTenantMatch) {
    const slug = protectedTenantMatch[1];
    const isLoggedOut = request.cookies.get('marketos_logged_out')?.value === '1';
    const hasStaffCookie = !isLoggedOut && request.cookies.has('marketos_staff_session');
    const hasSupabaseCookie =
      !isLoggedOut &&
      request.cookies.getAll().some((c) => SUPABASE_AUTH_COOKIE_REGEX.test(c.name));

    if (!hasStaffCookie && !hasSupabaseCookie) {
      const loginPath = subdomainSlug ? '/login' : `/t/${slug}/login`;
      const loginUrl = new URL(loginPath, request.url);
      const safeNext = sanitizeNextPath(effectivePathWithSearch, '', `/t/${slug}/`);
      if (safeNext) {
        loginUrl.searchParams.set('next', safeNext);
      }
      return stampStrictHeaders(NextResponse.redirect(loginUrl));
    }
  }

  // 3. Reescritura interna de subdominio con propagación de x-tenant-slug, x-pathname y CSP nonce
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-pathname', effectivePathWithSearch);
  requestHeaders.set('x-csp-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', dynamicCsp);

  if (subdomainSlug) {
    const url = request.nextUrl.clone();
    url.pathname = effectivePathname;
    requestHeaders.set('x-tenant-slug', subdomainSlug);
    return stampStrictHeaders(NextResponse.rewrite(url, { request: { headers: requestHeaders } }));
  }

  return stampStrictHeaders(NextResponse.next({ request: { headers: requestHeaders } }));
}

export const config = {
  matcher: [
    '/api/:path*',
    '/((?!_next/static|_next/image|icons/|media/|sw\\.js|favicon\\.ico|manifest\\.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webmanifest|woff2?|css|js|map|txt|xml|json)$).*)',
  ],
};
