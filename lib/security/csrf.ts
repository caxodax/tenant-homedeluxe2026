import type { NextRequest } from 'next/server';

export interface AppCspOptions {
  nonce?: string;
  frameAncestors?: string;
}

export function buildAppCsp(
  isProd = process.env.NODE_ENV === 'production',
  options?: AppCspOptions
): string {
  const scriptSrcParts = ["'self'"];
  if (options?.nonce) {
    scriptSrcParts.push(`'nonce-${options.nonce}'`);
  }
  if (!isProd) {
    scriptSrcParts.push("'unsafe-eval'");
  }
  scriptSrcParts.push('https://challenges.cloudflare.com');

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrcParts.join(' ')}`,
    // Keep 'unsafe-inline' on style-src (without nonce) so React inline style={{}} and TenantThemeInjector work.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    `img-src 'self' data: blob: https:${isProd ? '' : ' http:'}`,
    "font-src 'self' data: https://fonts.gstatic.com",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.r2.cloudflarestorage.com https://*.r2.dev https://challenges.cloudflare.com",
    "frame-src 'self' https://challenges.cloudflare.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  if (options?.frameAncestors) {
    directives.push(`frame-ancestors ${options.frameAncestors}`);
  }
  if (isProd) {
    directives.push('upgrade-insecure-requests');
  }
  return directives.join('; ');
}

const TRUSTED_FORWARDED_HOST_PROXIES = new Set(['vercel', 'cloudflare', 'nginx']);

function resolveExpectedRequestHost(request: Request | NextRequest, fallbackHost: string): string {
  const proxyMode = (process.env.TRUSTED_PROXY || '').trim().toLowerCase();
  const trustForwardedHost = Boolean(process.env.VERCEL) || TRUSTED_FORWARDED_HOST_PROXIES.has(proxyMode);
  const rawHost =
    (trustForwardedHost ? request.headers.get('x-forwarded-host') : null) ||
    request.headers.get('host') ||
    fallbackHost;
  return rawHost.split(',')[0].trim().toLowerCase();
}

export function isExemptAppCsrfPath(pathname: string): boolean {
  return (
    pathname === '/api/auth/impersonate' ||
    pathname.startsWith('/api/cron/')
  );
}

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function validateCsrfMutationRequest(
  request: Request | NextRequest,
  options?: {
    isExemptPath?: (pathname: string) => boolean;
    isMultipartAllowed?: (pathname: string) => boolean;
  }
): { ok: true } | { ok: false; status: 403; error: string } {
  const method = String(request.method || 'GET').toUpperCase();
  if (SAFE_HTTP_METHODS.has(method)) {
    return { ok: true };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(request.url);
  } catch {
    return { ok: false, status: 403, error: 'URL de solicitud inválida.' };
  }

  const isRevalidatePath = /^\/api\/tenant\/[a-z0-9_-]+\/revalidate\/?$/i.test(parsedUrl.pathname);
  const hasMachineRevalidateHeader =
    request.headers.has('x-marketos-revalidate-sig') || request.headers.has('authorization');
  if (isRevalidatePath && hasMachineRevalidateHeader) {
    return { ok: true };
  }

  const checkExempt = options?.isExemptPath ?? isExemptAppCsrfPath;
  if (checkExempt(parsedUrl.pathname)) {
    return { ok: true };
  }

  const expectedHost = resolveExpectedRequestHost(request, parsedUrl.host);
  if (!expectedHost) {
    return { ok: false, status: 403, error: 'Cabecera Host requerida.' };
  }

  const origin = request.headers.get('origin')?.trim();
  const referer = request.headers.get('referer')?.trim();
  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();

  if (origin !== undefined && origin !== '') {
    if (origin.toLowerCase() === 'null') {
      return { ok: false, status: 403, error: 'Solicitud bloqueada por protección CSRF (Origin nulo).' };
    }
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== expectedHost) {
        return {
          ok: false,
          status: 403,
          error: 'Solicitud bloqueada por protección CSRF (Origin distinto al Host).',
        };
      }
    } catch {
      return { ok: false, status: 403, error: 'Cabecera Origin malformada.' };
    }
  }

  if (secFetchSite) {
    if (secFetchSite === 'cross-site') {
      return { ok: false, status: 403, error: 'Solicitud bloqueada por protección CSRF (cross-site).' };
    }
    if (secFetchSite === 'same-site') {
      let matchesExpected = false;
      const sourceHeader = origin || referer;
      if (sourceHeader && sourceHeader.toLowerCase() !== 'null') {
        try {
          matchesExpected = new URL(sourceHeader).host.toLowerCase() === expectedHost;
        } catch {
          matchesExpected = false;
        }
      }
      if (!matchesExpected) {
        return {
          ok: false,
          status: 403,
          error: 'Solicitud bloqueada por protección CSRF (subdominio cruzado).',
        };
      }
    }
  } else if (!origin && referer) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      if (refHost !== expectedHost) {
        return {
          ok: false,
          status: 403,
          error: 'Solicitud bloqueada por protección CSRF (Referer externo).',
        };
      }
    } catch {
      return { ok: false, status: 403, error: 'Cabecera Referer malformada.' };
    }
  }

  if (parsedUrl.pathname.startsWith('/api/')) {
    const rawCt = (request.headers.get('content-type') || '').trim().toLowerCase();
    const mimeType = rawCt.split(';')[0].trim();
    const allowMultipart =
      options?.isMultipartAllowed?.(parsedUrl.pathname) ?? parsedUrl.pathname === '/api/media/upload';

    if (mimeType) {
      const validJson = mimeType === 'application/json' || mimeType === 'application/problem+json';
      const validMultipart = allowMultipart && mimeType === 'multipart/form-data';
      if (!validJson && !validMultipart) {
        return {
          ok: false,
          status: 403,
          error: 'Content-Type no permitido en mutación API.',
        };
      }
    } else {
      const contentLen = Number(request.headers.get('content-length') || '0');
      if (contentLen > 0 || Boolean(request.headers.get('transfer-encoding'))) {
        return {
          ok: false,
          status: 403,
          error: 'Content-Type application/json requerido.',
        };
      }
    }
  }

  return { ok: true };
}
