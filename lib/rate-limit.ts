import { NextResponse } from 'next/server';
import { pool } from '@/lib/db';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

function sanitizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().slice(0, 64);
  if (!cleaned || !/^[0-9a-fA-F:.-]+$/.test(cleaned)) return null;
  return cleaned;
}

export type TrustedProxyMode = 'vercel' | 'cloudflare' | 'nginx' | 'xff' | 'none' | 'auto';

const VALID_PROXY_MODES = new Set<TrustedProxyMode>([
  'vercel',
  'cloudflare',
  'nginx',
  'xff',
  'none',
  'auto',
]);

function resolveTrustedProxyMode(env: Record<string, string | undefined>): TrustedProxyMode {
  const rawMode = env.TRUSTED_PROXY?.trim().toLowerCase() as TrustedProxyMode | undefined;
  if (rawMode && VALID_PROXY_MODES.has(rawMode)) return rawMode;
  if (env.VERCEL) return 'vercel';
  if (env.NODE_ENV === 'production') return 'xff';
  return 'auto';
}

function firstVercelHop(headers: Headers): string | null {
  const vercelFwd = headers.get('x-vercel-forwarded-for');
  return vercelFwd ? sanitizeIp(vercelFwd.split(',')[0]) : null;
}

function lastForwardedHop(headers: Headers): string | null {
  const xff = headers.get('x-forwarded-for');
  if (!xff) return null;
  const hops = xff
    .split(',')
    .map((s) => sanitizeIp(s))
    .filter((s): s is string => Boolean(s));
  return hops.length > 0 ? hops[hops.length - 1] : null;
}

/**
 * SEC-07 / R2-10 / R3-11: Extrae la IP confiable del cliente leyendo únicamente la cabecera autoritativa
 * según `TRUSTED_PROXY` (`vercel` | `cloudflare` | `nginx` | `xff` | `none` | `auto`). En producción sin
 * `TRUSTED_PROXY` explícito, usa el último hop de XFF sin confiar ciegamente en `x-real-ip` spoofable.
 */
export function getTrustedClientIp(
  headers: Headers,
  env: Record<string, string | undefined> = process.env
): string {
  const mode = resolveTrustedProxyMode(env);
  if (mode === 'none') return 'unknown';
  if (mode === 'vercel') return firstVercelHop(headers) ?? lastForwardedHop(headers) ?? 'unknown';
  if (mode === 'cloudflare') return sanitizeIp(headers.get('cf-connecting-ip')) ?? 'unknown';
  if (mode === 'nginx') return sanitizeIp(headers.get('x-real-ip')) ?? lastForwardedHop(headers) ?? 'unknown';
  if (mode === 'xff') return lastForwardedHop(headers) ?? 'unknown';
  return (
    firstVercelHop(headers) ??
    sanitizeIp(headers.get('cf-connecting-ip')) ??
    sanitizeIp(headers.get('x-real-ip')) ??
    lastForwardedHop(headers) ??
    'unknown'
  );
}

/**
 * R3-11: Prefijo de subred (/24 para IPv4, /64 para IPv6) para lockout anti-brute-force sin DoS global.
 */
export function getClientIpSubnetPrefix(ip: string): string {
  const trimmed = String(ip || '').trim().toLowerCase();
  if (!trimmed || trimmed === 'unknown') return 'unknown';
  const mapped = trimmed.startsWith('::ffff:') ? trimmed.slice('::ffff:'.length) : trimmed;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mapped)) {
    return mapped.split('.').slice(0, 3).join('.');
  }
  if (mapped.includes(':')) {
    return mapped.split(':').slice(0, 4).join(':') || 'unknown';
  }
  return trimmed.slice(0, 32);
}

export function checkMemoryRateLimit(
  key: string,
  limit: number,
  windowMs: number
): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  if (buckets.size > 5000) {
    for (const [k, b] of buckets) {
      if (b.resetAt <= now) buckets.delete(k);
    }
  }

  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    const next: Bucket = { count: 1, resetAt: now + windowMs };
    buckets.set(key, next);
    return { allowed: true, remaining: Math.max(0, limit - 1), resetAt: next.resetAt };
  }

  current.count += 1;
  return {
    allowed: current.count <= limit,
    remaining: Math.max(0, limit - current.count),
    resetAt: current.resetAt,
  };
}

async function checkUpstashRestRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<{ allowed: boolean; remaining: number; resetAt: number } | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;

  const redisKey = `rl:${key}`;
  try {
    const res = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        ['INCR', redisKey],
        ['PTTL', redisKey],
      ]),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;

    const payload = (await res.json()) as Array<{ result?: unknown }>;
    const count = Number(payload?.[0]?.result ?? 0);
    let pttl = Number(payload?.[1]?.result ?? -1);
    if (!Number.isFinite(count) || count <= 0) return null;

    if (pttl < 0) {
      await fetch(`${url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([['PEXPIRE', redisKey, windowMs]]),
        signal: AbortSignal.timeout(1000),
      }).catch(() => {});
      pttl = windowMs;
    }

    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      resetAt: Date.now() + Math.max(1000, pttl),
    };
  } catch {
    return null;
  }
}

/**
 * SEC-07: Rate limit distribuido (Upstash REST -> PostgreSQL `platform.rpc_rate_limit_hit` -> fallback memoria local).
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<{ allowed: boolean; remaining: number; resetAt: number }> {
  const redisRes = await checkUpstashRestRateLimit(key, limit, windowMs);
  if (redisRes) return redisRes;

  try {
    const res = await pool.query<{
      res?: { allowed?: boolean; remaining?: number; reset_at_ms?: number } | null;
    }>(`SELECT platform.rpc_rate_limit_hit($1, $2, $3) AS res`, [
      key.slice(0, 220),
      Math.max(1, Math.trunc(limit)),
      Math.max(1000, Math.trunc(windowMs)),
    ]);
    const row = res.rows[0]?.res;
    if (row && typeof row.allowed === 'boolean') {
      return {
        allowed: row.allowed,
        remaining: Number(row.remaining ?? 0),
        resetAt: Number(row.reset_at_ms ?? Date.now() + windowMs),
      };
    }
  } catch {
    // fallback limpio a memoria local si la RPC aún no existe o está en entorno mock
  }

  return checkMemoryRateLimit(key, limit, windowMs);
}

/**
 * R3-11: Consulta el contador de rate-limit sin incrementarlo (evita auto-bloqueo en logins válidos).
 */
export async function peekRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<{ allowed: boolean; remaining: number; resetAt: number }> {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) {
    try {
      const redisKey = `rl:${key}`;
      const res = await fetch(`${url}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([['GET', redisKey], ['PTTL', redisKey]]),
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        const payload = (await res.json()) as Array<{ result?: unknown }>;
        const count = Number(payload?.[0]?.result ?? 0);
        const pttl = Number(payload?.[1]?.result ?? -1);
        if (Number.isFinite(count) && count >= 0) {
          return {
            allowed: count < limit,
            remaining: Math.max(0, limit - count),
            resetAt: Date.now() + (pttl > 0 ? pttl : windowMs),
          };
        }
      }
    } catch {
      // fallback PG / memoria
    }
  }

  try {
    const nowMs = Date.now();
    const res = await pool.query<{
      res?: {
        allowed?: boolean;
        remaining?: number;
        reset_at_ms?: number | string;
        found?: boolean;
      } | null;
    }>(`SELECT platform.rpc_rate_limit_peek($1, $2) AS res`, [
      key.slice(0, 220),
      Math.max(1, Math.trunc(limit)),
    ]);
    const row = res.rows[0]?.res;
    if (row && typeof row.allowed === 'boolean') {
      const resetMs = Number(row.reset_at_ms ?? 0);
      return {
        allowed: row.allowed,
        remaining: Number(row.remaining ?? limit),
        resetAt: resetMs > 0 ? resetMs : nowMs + windowMs,
      };
    }
    return { allowed: true, remaining: limit, resetAt: nowMs + windowMs };
  } catch {
    const current = buckets.get(key);
    const nowMs = Date.now();
    if (!current || current.resetAt <= nowMs) {
      return { allowed: true, remaining: limit, resetAt: nowMs + windowMs };
    }
    return {
      allowed: current.count < limit,
      remaining: Math.max(0, limit - current.count),
      resetAt: current.resetAt,
    };
  }
}

export function rateLimitExceededResponse(
  resetAt: number,
  message = 'Demasiadas solicitudes. Intenta nuevamente en unos momentos.'
): NextResponse {
  const retryAfter = String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)));
  return NextResponse.json(
    { error: message },
    {
      status: 429,
      headers: { 'Retry-After': retryAfter },
    }
  );
}
