const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const SCHEME_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const LOGIN_PATH_REGEX = /^\/(?:t\/[^/]+\/)?login(?:\/|$)/i;
const API_PATH_REGEX = /^\/api(?:\/|$)/i;

/**
 * Sanitiza rutas internas usadas en redirecciones (?next=) para bloquear Open Redirects,
 * esquemas externos (`http:`, `javascript:`), barras invertidas y bucles hacia `/login`.
 */
export function sanitizeNextPath(
  raw: string | null | undefined,
  fallback: string,
  allowedPrefix?: string
): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHAR_REGEX.test(trimmed)) return fallback;

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return fallback;
  }

  if (CONTROL_CHAR_REGEX.test(decoded)) return fallback;
  if (trimmed.includes('\\') || decoded.includes('\\')) return fallback;
  if (!trimmed.startsWith('/') || !decoded.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || decoded.startsWith('//')) return fallback;
  if (SCHEME_REGEX.test(trimmed) || SCHEME_REGEX.test(decoded)) return fallback;

  let parsed: URL;
  try {
    parsed = new URL(trimmed, 'http://localhost');
  } catch {
    return fallback;
  }

  if (parsed.origin !== 'http://localhost') return fallback;

  const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  if (!normalized.startsWith('/') || normalized.startsWith('//')) return fallback;
  if (LOGIN_PATH_REGEX.test(parsed.pathname) || API_PATH_REGEX.test(parsed.pathname)) {
    return fallback;
  }

  if (allowedPrefix) {
    const cleanPrefix = allowedPrefix.endsWith('/') ? allowedPrefix : `${allowedPrefix}/`;
    const baseWithoutSlash = cleanPrefix.slice(0, -1);
    if (
      parsed.pathname !== baseWithoutSlash &&
      !parsed.pathname.startsWith(cleanPrefix)
    ) {
      return fallback;
    }
  }

  return normalized;
}
