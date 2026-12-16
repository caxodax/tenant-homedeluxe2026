import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createHmac, timingSafeEqual } from 'crypto';
import path from 'path';
import { hasPermission, type TenantPermission } from './auth/rbac';

export const PUBLIC_CDN_FOLDERS = new Set(['products', 'categories', 'logos', 'banners', 'branding']);
export const PUBLIC_MEDIA_FOLDERS = new Set([
  'products',
  'categories',
  'logos',
  'banners',
  'branding',
  'general',
]);
export const PRIVATE_MEDIA_FOLDERS = new Set([
  'proofs',
  'payment-proofs',
  'payroll',
  'treasury',
  'shrinkages',
  'fiscal',
]);

export type MediaVisibility = 'public' | 'private';

export class MediaSecurityError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'MediaSecurityError';
    this.statusCode = statusCode;
  }
}

export function isPrivateMediaFolder(folder: string): boolean {
  return PRIVATE_MEDIA_FOLDERS.has(String(folder || '').toLowerCase().trim());
}

export function isTenantSlugAllowedInDeployment(
  tenantSlug: string,
  env: Record<string, string | undefined> = process.env
): boolean {
  const candidate = String(tenantSlug || '').toLowerCase().trim();
  if (!candidate) return false;
  const locked = (env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG || '').toLowerCase().trim();
  return !locked || locked === candidate;
}

export function getR2PublicBucketName(
  env: Record<string, string | undefined> = process.env
): string {
  return (env.R2_PUBLIC_BUCKET_NAME || env.R2_BUCKET_NAME || 'marketos-media').trim();
}

export function getR2PrivateBucketName(
  env: Record<string, string | undefined> = process.env
): string {
  const pub = getR2PublicBucketName(env);
  const priv = (env.R2_PRIVATE_BUCKET_NAME || `${pub}-private`).trim();
  if (!priv || priv === pub) {
    throw new MediaSecurityError(
      'ARC-02 Config Error: R2_PRIVATE_BUCKET_NAME debe existir y ser distinto de R2_PUBLIC_BUCKET_NAME.',
      500
    );
  }
  return priv;
}

/** Alias legado para compatibilidad; apunta exclusivamente al bucket público. */
export const R2_BUCKET_NAME = getR2PublicBucketName();

export function resolveR2BucketForFolder(
  folder: string,
  env: Record<string, string | undefined> = process.env
): { visibility: MediaVisibility; bucket: string } {
  const norm = String(folder || '').toLowerCase().trim();
  if (PRIVATE_MEDIA_FOLDERS.has(norm)) {
    return { visibility: 'private', bucket: getR2PrivateBucketName(env) };
  }
  if (PUBLIC_MEDIA_FOLDERS.has(norm)) {
    return { visibility: 'public', bucket: getR2PublicBucketName(env) };
  }
  throw new MediaSecurityError(`Carpeta multimedia no permitida: ${folder}`, 400);
}

export function resolvePublicMediaCdnUrl(
  key: string,
  folder: string,
  env: Record<string, string | undefined> = process.env
): string | null {
  const norm = String(folder || '').toLowerCase().trim();
  if (!PUBLIC_CDN_FOLDERS.has(norm)) {
    return null;
  }
  const domain = (env.R2_PUBLIC_DOMAIN || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (!domain) return null;
  return `https://${domain}/${key.replace(/^\/+/, '')}`;
}

export const PRESIGN_MAX_BYTES = 5 * 1024 * 1024;
export const CONTENT_TYPE_EXTENSIONS: Record<string, string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
};

const PRESIGN_PATH_PERMISSIONS: Record<string, TenantPermission[]> = {
  products: ['inventory'],
  categories: ['inventory'],
  logos: ['settings'],
  banners: ['settings'],
  branding: ['settings'],
  general: ['settings'],
  payroll: ['finance'],
  shrinkages: ['inventory'],
  treasury: ['finance', 'pos'],
  fiscal: ['finance', 'orders', 'pos'],
  proofs: ['orders', 'appointments', 'pos'],
  'payment-proofs': ['orders', 'appointments', 'pos'],
};

const PRIVATE_FOLDER_POLICY: Record<
  string,
  { permissions: TenantPermission[]; blockedRoles: ReadonlySet<string> }
> = {
  fiscal: {
    permissions: ['finance'],
    blockedRoles: new Set(['KITCHEN', 'DELIVERY', 'WAITER', 'INVENTORY', 'SPECIALIST']),
  },
  treasury: {
    permissions: ['finance', 'pos'],
    blockedRoles: new Set(['KITCHEN', 'DELIVERY', 'WAITER', 'INVENTORY', 'SPECIALIST']),
  },
  payroll: {
    permissions: ['finance'],
    blockedRoles: new Set(['KITCHEN', 'DELIVERY', 'WAITER', 'INVENTORY', 'SPECIALIST', 'CASHIER', 'SALES_REP']),
  },
  proofs: {
    permissions: ['orders', 'appointments', 'pos', 'cxc', 'quotes', 'finance'],
    blockedRoles: new Set(['KITCHEN', 'DELIVERY', 'WAITER', 'INVENTORY', 'SPECIALIST']),
  },
  'payment-proofs': {
    permissions: ['orders', 'appointments', 'pos', 'cxc', 'quotes', 'finance'],
    blockedRoles: new Set(['KITCHEN', 'DELIVERY', 'WAITER', 'INVENTORY', 'SPECIALIST']),
  },
  shrinkages: {
    permissions: ['inventory', 'finance'],
    blockedRoles: new Set(['KITCHEN', 'DELIVERY', 'WAITER', 'SPECIALIST', 'CASHIER', 'SALES_REP']),
  },
};

export function canAccessPrivateMediaFolder(
  actor: { role: string; customPermissions?: string[] | null; isSuperAdmin?: boolean },
  folder: string
): boolean {
  const normalized = folder.trim().toLowerCase();
  const policy = PRIVATE_FOLDER_POLICY[normalized];
  if (!policy) return false;
  if (actor.isSuperAdmin) return true;
  const roleUpper = (actor.role || '').trim().toUpperCase();
  if (policy.blockedRoles.has(roleUpper)) return false;
  return policy.permissions.some((perm) =>
    hasPermission(roleUpper, perm, actor.customPermissions ?? undefined)
  );
}

export function isFilenameMatchingContentType(filename: string, contentType: string): boolean {
  const clean = String(filename || '').trim();
  if (
    !clean ||
    clean.includes('/') ||
    clean.includes('\\') ||
    clean.includes('\0') ||
    clean.includes('..')
  ) {
    return false;
  }
  const ext = path.posix.extname(clean.toLowerCase());
  const allowed = CONTENT_TYPE_EXTENSIONS[contentType];
  return Boolean(allowed && ext && allowed.includes(ext));
}

export function getRequiredPermissionsForPresignPath(uploadPath: string): TenantPermission[] {
  return PRESIGN_PATH_PERMISSIONS[uploadPath] ?? ['settings'];
}

export function getNonImageMediaSecurityHeaders(
  key: string,
  contentType: string
): Record<string, string> {
  if (contentType.toLowerCase().startsWith('image/')) {
    return {};
  }
  const safeName = path.posix.basename(key).replace(/[^a-zA-Z0-9._-]/g, '_') || 'download';
  return {
    'Content-Disposition': `attachment; filename="${safeName}"`,
    'Content-Security-Policy': "sandbox; default-src 'none'",
  };
}

const cachedClients = new Map<string, S3Client>();

/**
 * Reutiliza S3Client por visibilidad y credenciales activas (public vs private).
 * Deployments de tenant pueden recibir solo llaves públicas (o ninguna) y delegar
 * operaciones privadas al proxy firmado de plataforma (`MEDIA_PROXY_URL`).
 */
export function getR2Client(
  visibility: MediaVisibility = 'public',
  env: Record<string, string | undefined> = process.env
): S3Client | null {
  const accountId = (env.R2_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const accessKeyId =
    visibility === 'private'
      ? (env.R2_PRIVATE_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID || '').trim()
      : (env.R2_PUBLIC_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey =
    visibility === 'private'
      ? (env.R2_PRIVATE_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY || '').trim()
      : (env.R2_PUBLIC_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY || '').trim();

  if (!accountId || !accessKeyId || !secretAccessKey) {
    return null;
  }

  const cacheKey = `${visibility}:${accountId}:${accessKeyId}:${secretAccessKey.length}`;
  const existing = cachedClients.get(cacheKey);
  if (existing) {
    return existing;
  }

  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
  cachedClients.set(cacheKey, client);
  return client;
}

export function signMediaProxyHeaders(opts: {
  method: 'GET' | 'PUT';
  tenantSlug: string;
  visibility: MediaVisibility;
  key: string;
  secret: string;
  timestampSec?: number;
}): Record<string, string> {
  const tenantSlug = opts.tenantSlug.toLowerCase().trim();
  const ts = String(opts.timestampSec ?? Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', opts.secret)
    .update(`${opts.method}\n${tenantSlug}\n${opts.visibility}\n${opts.key}\n${ts}`)
    .digest('hex');

  return {
    'x-media-tenant': tenantSlug,
    'x-media-ts': ts,
    'x-media-sig': sig,
  };
}

function assertKeyWithinTenantFolder(tenantSlug: string, folder: string, key: string): void {
  const slug = tenantSlug.toLowerCase().trim();
  const normFolder = folder.toLowerCase().trim();
  if (!isTenantSlugAllowedInDeployment(slug)) {
    throw new MediaSecurityError('Comercio no autorizado en este deployment', 403);
  }
  if (!key.toLowerCase().startsWith(`${slug}/${normFolder}/`)) {
    throw new MediaSecurityError('Clave de almacenamiento fuera del ámbito del comercio', 403);
  }
}

export async function putMediaObject(opts: {
  tenantSlug: string;
  folder: string;
  key: string;
  body: Buffer | Uint8Array;
  contentType: string;
  cacheControl?: string;
}): Promise<{
  stored: boolean;
  backend: 'cloudflare_r2' | 'media_proxy' | 'none';
  bucket: string;
  visibility: MediaVisibility;
}> {
  const normSlug = opts.tenantSlug.toLowerCase().trim();
  const normFolder = opts.folder.toLowerCase().trim();
  assertKeyWithinTenantFolder(normSlug, normFolder, opts.key);
  const { visibility, bucket } = resolveR2BucketForFolder(normFolder);

  const s3 = getR2Client(visibility);
  if (s3) {
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: opts.key,
          Body: opts.body,
          ContentType: opts.contentType,
          ...(opts.cacheControl ? { CacheControl: opts.cacheControl } : {}),
        })
      );
      return { stored: true, backend: 'cloudflare_r2', bucket, visibility };
    } catch (err) {
      console.error('[R2 putMediaObject] Error subiendo a R2:', err);
      return { stored: false, backend: 'none', bucket, visibility };
    }
  }

  const proxyUrl = (process.env.MEDIA_PROXY_URL || '').trim();
  const proxySecret = (process.env.MEDIA_PROXY_SECRET || '').trim();
  if (proxyUrl && proxySecret) {
    try {
      const target = new URL(proxyUrl);
      target.searchParams.set('visibility', visibility);
      target.searchParams.set('key', opts.key);
      const res = await fetch(target.toString(), {
        method: 'PUT',
        headers: {
          ...signMediaProxyHeaders({
            method: 'PUT',
            tenantSlug: normSlug,
            visibility,
            key: opts.key,
            secret: proxySecret,
          }),
          'Content-Type': opts.contentType,
          ...(opts.cacheControl ? { 'x-media-cache-control': opts.cacheControl } : {}),
        },
        body: Buffer.from(opts.body),
      });
      if (res.ok) {
        return { stored: true, backend: 'media_proxy', bucket, visibility };
      }
      if (res.status === 401 || res.status === 403) {
        throw new MediaSecurityError('Media proxy rechazó la escritura por firma o alcance.', res.status);
      }
    } catch (err) {
      if (err instanceof MediaSecurityError) throw err;
      console.error('[R2 putMediaObject] Error subiendo vía media proxy:', err);
    }
  }

  return { stored: false, backend: 'none', bucket, visibility };
}

export type GetMediaObjectResult =
  | {
      status: 200;
      body: ReadableStream<Uint8Array>;
      contentType?: string;
      contentLength?: number;
      etag?: string;
      bucket: string;
    }
  | { status: 304; etag?: string; bucket: string }
  | { status: 404 | 502; bucket: string }
  | null;

export async function getMediaObject(opts: {
  tenantSlug: string;
  folder: string;
  key: string;
  ifNoneMatch?: string;
}): Promise<GetMediaObjectResult> {
  const normSlug = opts.tenantSlug.toLowerCase().trim();
  const normFolder = opts.folder.toLowerCase().trim();
  assertKeyWithinTenantFolder(normSlug, normFolder, opts.key);
  const { visibility, bucket } = resolveR2BucketForFolder(normFolder);

  const s3 = getR2Client(visibility);
  if (s3) {
    try {
      const response = await s3.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: opts.key,
          ...(visibility === 'public' && opts.ifNoneMatch ? { IfNoneMatch: opts.ifNoneMatch } : {}),
        })
      );

      if (visibility === 'public' && opts.ifNoneMatch && response.ETag && opts.ifNoneMatch === response.ETag) {
        void response.Body?.transformToWebStream().cancel().catch(() => {});
        return { status: 304, etag: response.ETag, bucket };
      }

      if (response.Body) {
        return {
          status: 200,
          body: response.Body.transformToWebStream(),
          contentType: response.ContentType,
          contentLength: response.ContentLength,
          etag: response.ETag,
          bucket,
        };
      }
      return { status: 404, bucket };
    } catch (err: unknown) {
      const s3Err = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      const statusCode = s3Err?.$metadata?.httpStatusCode;
      if (visibility === 'public' && statusCode === 304) {
        return { status: 304, etag: opts.ifNoneMatch, bucket };
      }
      if (statusCode === 404 || s3Err?.name === 'NoSuchKey') {
        return { status: 404, bucket };
      }
      return { status: 502, bucket };
    }
  }

  const proxyUrl = (process.env.MEDIA_PROXY_URL || '').trim();
  const proxySecret = (process.env.MEDIA_PROXY_SECRET || '').trim();
  if (proxyUrl && proxySecret) {
    try {
      const target = new URL(proxyUrl);
      target.searchParams.set('visibility', visibility);
      target.searchParams.set('key', opts.key);
      const headers: Record<string, string> = signMediaProxyHeaders({
        method: 'GET',
        tenantSlug: normSlug,
        visibility,
        key: opts.key,
        secret: proxySecret,
      });
      if (visibility === 'public' && opts.ifNoneMatch) {
        headers['If-None-Match'] = opts.ifNoneMatch;
      }

      const res = await fetch(target.toString(), { method: 'GET', headers });
      if (visibility === 'public' && res.status === 304) {
        return { status: 304, etag: res.headers.get('etag') || opts.ifNoneMatch, bucket };
      }
      if (res.status === 404) {
        return { status: 404, bucket };
      }
      if (res.ok && res.body) {
        const lenHeader = res.headers.get('content-length');
        return {
          status: 200,
          body: res.body,
          contentType: res.headers.get('content-type') || undefined,
          contentLength: lenHeader ? Number(lenHeader) : undefined,
          etag: res.headers.get('etag') || undefined,
          bucket,
        };
      }
      return { status: 502, bucket };
    } catch {
      return { status: 502, bucket };
    }
  }

  return null;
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

const SIGNED_PRIVATE_FOLDERS = new Set(['proofs', 'payment-proofs']);
const SAFE_FILENAME_SEGMENT = /^[a-zA-Z0-9._-]+$/;

function getMediaSigningSecret(): string | null {
  const secret = (process.env.AUTH_SESSION_SECRET || process.env.SESSION_SECRET || '').trim();
  return secret.length >= 32 ? secret : null;
}

function deriveMediaSigningKey(tenantSlug: string): Buffer | null {
  const secret = getMediaSigningSecret();
  const normalizedSlug = tenantSlug.toLowerCase().trim();
  if (!secret || !normalizedSlug) return null;
  return createHmac('sha256', secret).update(`media-sign:v1:${normalizedSlug}`).digest();
}

function parseScopedMediaKey(
  rawUrl: string | null | undefined,
  expectedSlug: string,
  allowedFolders: Set<string>
): string | null {
  const cleanSlug = String(expectedSlug || '').toLowerCase().trim();
  const raw = String(rawUrl || '').trim();
  if (
    !cleanSlug ||
    !raw.startsWith('/api/media/') ||
    raw.includes('?') ||
    raw.includes('#') ||
    raw.includes('\\') ||
    raw.includes('\0') ||
    raw.includes('..')
  ) {
    return null;
  }

  const rawKey = raw.slice('/api/media/'.length);
  const parts = rawKey.split('/');
  if (parts.length !== 3) return null;
  const [slugSeg, folderSeg, fileSeg] = parts;
  if (slugSeg.toLowerCase() !== cleanSlug) return null;
  if (!allowedFolders.has(folderSeg.toLowerCase())) return null;
  if (!fileSeg || fileSeg === '.' || fileSeg === '..' || !SAFE_FILENAME_SEGMENT.test(fileSeg)) {
    return null;
  }
  return rawKey;
}

/**
 * SEC-01: Valida que una URL de comprobante pertenezca estrictamente al comercio y carpeta proofs/.
 */
export function isValidTenantProofUrl(
  url: string | null | undefined,
  expectedSlug: string
): boolean {
  return parseScopedMediaKey(url, expectedSlug, SIGNED_PRIVATE_FOLDERS) !== null;
}

/**
 * R3-11: Valida rutas o llaves R2 privadas de soporte (/api/media/<slug>/<folder>/<file> o <slug>/<folder>/<file>).
 */
export function isValidTenantScopedMediaRef(
  ref: string | null | undefined,
  expectedSlug: string,
  allowedFolders: string[]
): boolean {
  const raw = String(ref || '').trim();
  if (!raw) return false;
  const asMediaUrl = raw.startsWith('/api/media/')
    ? raw
    : !raw.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(raw)
      ? `/api/media/${raw}`
      : raw;
  const allowed = new Set(allowedFolders.map((f) => f.toLowerCase().trim()));
  return parseScopedMediaKey(asMediaUrl, expectedSlug, allowed) !== null;
}

/**
 * SEC-03: Valida URLs de logos/banners en settings e icon:
 * solo URL externa HTTPS pública o /api/media/<slug>/<allowedFolder>/<file>.
 */
export function isValidTenantPublicMediaUrl(
  url: string | null | undefined,
  expectedSlug: string,
  allowedFolders: string[]
): boolean {
  const raw = String(url || '').trim();
  if (!raw || raw.includes('\0') || raw.includes('\\') || raw.includes('..')) {
    return false;
  }
  if (/^https:\/\//i.test(raw)) {
    return isSafeExternalAssetUrl(raw);
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    return false;
  }
  const normalizedSet = new Set(allowedFolders.map((f) => f.toLowerCase().trim()));
  return parseScopedMediaKey(raw, expectedSlug, normalizedSet) !== null;
}

/**
 * SEC-01 / S-03: Firma URL temporal de lectura únicamente para comprobantes del propio tenant (/api/media/<slug>/proofs/...).
 * Retorna null (fail-closed) si la ruta, el tenant, la carpeta o el secreto son inválidos.
 */
export function signPrivateMediaUrl(
  mediaUrl: string | null | undefined,
  opts: {
    expectedSlug: string;
    allowedFolders?: string[];
    ttlSeconds?: number;
  }
): string | null {
  const allowed = new Set(
    (opts.allowedFolders && opts.allowedFolders.length > 0
      ? opts.allowedFolders
      : Array.from(SIGNED_PRIVATE_FOLDERS)
    ).map((f) => f.toLowerCase().trim())
  );
  const rawKey = parseScopedMediaKey(mediaUrl, opts.expectedSlug, allowed);
  if (!rawKey) return null;

  const tenantKey = deriveMediaSigningKey(opts.expectedSlug);
  if (!tenantKey) return null;

  const ttl = opts.ttlSeconds ?? 900;
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const sig = createHmac('sha256', tenantKey).update(`media:${rawKey}:${exp}`).digest('hex');
  return `/api/media/${rawKey}?exp=${exp}&sig=${sig}`;
}

export function verifyPrivateMediaSignature(
  rawKey: string,
  expParam: string | null,
  sigParam: string | null
): boolean {
  if (!rawKey || !expParam || !sigParam) return false;
  if (rawKey.includes('..') || rawKey.includes('\\') || rawKey.includes('\0')) return false;

  const parts = rawKey.split('/');
  if (parts.length !== 3) return false;
  const [slugSeg, folderSeg, fileSeg] = parts;
  if (!slugSeg || !SIGNED_PRIVATE_FOLDERS.has(folderSeg.toLowerCase())) return false;
  if (!fileSeg || fileSeg === '.' || fileSeg === '..' || !SAFE_FILENAME_SEGMENT.test(fileSeg)) {
    return false;
  }

  const tenantKey = deriveMediaSigningKey(slugSeg);
  if (!tenantKey) return false;

  const exp = Number(expParam);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  const expected = createHmac('sha256', tenantKey).update(`media:${rawKey}:${exp}`).digest('hex');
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
