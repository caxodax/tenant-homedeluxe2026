const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Genera un UUID v4 único por intención de envío para proteger reintentos en red inestable. */
export function generateIdempotencyKey(): string {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Extrae y valida UUID de idempotency_key desde el body o cabeceras estándar sin romper llamadas legadas. */
export function extractIdempotencyKey(
  bodyKey: unknown,
  headers?: Pick<Headers, 'get'>
): string | undefined {
  const raw =
    typeof bodyKey === 'string' && bodyKey.trim()
      ? bodyKey.trim()
      : headers?.get('idempotency-key')?.trim() ||
        headers?.get('x-idempotency-key')?.trim() ||
        '';
  return raw && UUID_RE.test(raw) ? raw.toLowerCase() : undefined;
}
