// proxy.ts — Proxy multi-tenant y Anillo Perimetral de Seguridad Next.js 16
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const RESERVED_SUBDOMAINS = new Set(['www', 'app', 'platform']);
const SUPABASE_AUTH_COOKIE_REGEX = /^sb-.*-auth-token(\.\d+)?$/;

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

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
      return NextResponse.redirect(loginUrl);
    }
  }

  // 3. Reescritura interna de subdominio con propagación de x-tenant-slug y x-pathname
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-pathname', effectivePathname);

  if (subdomainSlug) {
    const url = request.nextUrl.clone();
    url.pathname = effectivePathname;
    requestHeaders.set('x-tenant-slug', subdomainSlug);
    return NextResponse.rewrite(url, { request: { headers: requestHeaders } });
  }

  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|api/|icons/|media/|sw\\.js|favicon\\.ico|manifest\\.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webmanifest|woff2?|css|js|map|txt|xml|json)$).*)',
  ],
};
