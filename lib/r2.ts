import { S3Client } from '@aws-sdk/client-s3';
import { createHmac, timingSafeEqual } from 'crypto';
import path from 'path';

export const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || 'marketos-media';

let cachedClient: S3Client | null | undefined;

/**
 * Reutiliza una única instancia de S3Client por proceso/contenedor cálido.
 */
export function getR2Client(): S3Client | null {
  if (cachedClient !== undefined) {
    return cachedClient;
  }

  const accountId = process.env.R2_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    cachedClient = null;
    return null;
  }

  cachedClient = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return cachedClient;
}

/**
 * S-03: Resuelve una ruta dentro de baseDir bloqueando cualquier intento de Path Traversal.
 */
export function resolveSafeLocalPath(baseDir: string, relativeKey: string): string | null {
  if (!relativeKey || relativeKey.includes('\0')) return null;
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativeKey);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return resolved;
}

function getMediaSigningSecret(): string | null {
  const secret = process.env.AUTH_SESSION_SECRET;
  return secret && secret.length >= 16 ? secret : null;
}

/**
 * S-03: Firma URL temporal de lectura para comprobantes privados (/api/media/<slug>/proofs/...).
 */
export function signPrivateMediaUrl(mediaUrl: string, ttlSeconds = 900): string {
  if (!mediaUrl.startsWith('/api/media/')) return mediaUrl;
  const secret = getMediaSigningSecret();
  if (!secret) return mediaUrl;

  const cleanPath = mediaUrl.split('?')[0];
  const rawKey = cleanPath.slice('/api/media/'.length);
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = createHmac('sha256', secret).update(`media:${rawKey}:${exp}`).digest('hex');
  return `${cleanPath}?exp=${exp}&sig=${sig}`;
}

export function verifyPrivateMediaSignature(
  rawKey: string,
  expParam: string | null,
  sigParam: string | null
): boolean {
  if (!rawKey || !expParam || !sigParam) return false;
  const secret = getMediaSigningSecret();
  if (!secret) return false;

  const exp = Number(expParam);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  const expected = createHmac('sha256', secret).update(`media:${rawKey}:${exp}`).digest('hex');
  const sigBuf = Buffer.from(sigParam);
  const expBuf = Buffer.from(expected);
  return sigBuf.length === expBuf.length && timingSafeEqual(sigBuf, expBuf);
}

/**
 * S-03: Guardia anti-SSRF para URLs externas de logos (solo HTTPS hacia hosts públicos).
 */
export function isSafeExternalAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('[') ||
      host.includes(':')
    ) {
      return false;
    }
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}
