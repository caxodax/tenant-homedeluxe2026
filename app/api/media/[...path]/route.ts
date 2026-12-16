import { NextRequest, NextResponse } from 'next/server';
import {
  canAccessPrivateMediaFolder,
  getMediaObject,
  getNonImageMediaSecurityHeaders,
  isTenantSlugAllowedInDeployment,
  MediaSecurityError,
  PRIVATE_MEDIA_FOLDERS,
  PUBLIC_MEDIA_FOLDERS,
  resolveSafeLocalPath,
  verifyPrivateMediaSignature,
} from '@/lib/r2';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import {
  clampImageQuality,
  snapResponsiveWidth,
} from '@/lib/media/responsive-image';
import {
  isSharpPixelLimitError,
  MAX_MEDIA_TRANSFORM_BYTES,
  readStreamWithByteLimit,
  recordSharpTransform,
  runSingleflight,
  SHARP_LIMIT_INPUT_PIXELS,
  withSharpSemaphore,
} from '@/lib/media/sharp-guard';
import { createReadStream } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import { Readable } from 'stream';

const TRANSFORMABLE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_VARIANT_ENTRIES = 200;
const MAX_VARIANT_BYTES = 32 * 1024 * 1024;
const variantCache = new Map<string, { buffer: Buffer; etag: string }>();
const inFlightVariants = new Map<string, Promise<{ buffer: Buffer; etag: string }>>();
let variantCacheBytes = 0;

function getCachedVariant(variantKey: string): { buffer: Buffer; etag: string } | null {
  const hit = variantCache.get(variantKey);
  if (!hit) return null;
  variantCache.delete(variantKey);
  variantCache.set(variantKey, hit);
  return hit;
}

function setCachedVariant(variantKey: string, entry: { buffer: Buffer; etag: string }): void {
  if (entry.buffer.length > 4 * 1024 * 1024) return;
  const existing = variantCache.get(variantKey);
  if (existing) {
    variantCacheBytes -= existing.buffer.length;
    variantCache.delete(variantKey);
  }
  while (
    (variantCache.size >= MAX_VARIANT_ENTRIES ||
      variantCacheBytes + entry.buffer.length > MAX_VARIANT_BYTES) &&
    variantCache.size > 0
  ) {
    const oldestKey = variantCache.keys().next().value;
    if (!oldestKey) break;
    const oldestVal = variantCache.get(oldestKey);
    variantCache.delete(oldestKey);
    if (oldestVal) variantCacheBytes -= oldestVal.buffer.length;
  }
  variantCache.set(variantKey, entry);
  variantCacheBytes += entry.buffer.length;
}

function respondWithVariant(
  entry: { buffer: Buffer; etag: string },
  width: number,
  quality: number,
  cacheHeaders: Record<string, string>,
  ifNoneMatch?: string
): NextResponse {
  const headers: Record<string, string> = {
    ...cacheHeaders,
    ETag: entry.etag,
    'X-Image-Variant': `w=${width};q=${quality}`,
  };
  if (ifNoneMatch && ifNoneMatch === entry.etag) {
    return new NextResponse(null, { status: 304, headers });
  }
  return new NextResponse(new Uint8Array(entry.buffer), {
    status: 200,
    headers: {
      'Content-Type': 'image/webp',
      'Content-Length': String(entry.buffer.length),
      ...headers,
    },
  });
}

async function buildAndServeVariant({
  loadBuffer,
  cancelSource,
  rawKey,
  baseTag,
  targetWidth,
  targetQuality,
  cacheHeaders,
  ifNoneMatch,
}: {
  loadBuffer: () => Promise<Buffer>;
  cancelSource?: () => Promise<void>;
  rawKey: string;
  baseTag: string;
  targetWidth: number;
  targetQuality: number;
  cacheHeaders: Record<string, string>;
  ifNoneMatch?: string;
}): Promise<NextResponse> {
  const variantKey = `${rawKey}:w${targetWidth}:q${targetQuality}`;
  const variantEtag = `W/"v1-${baseTag}-w${targetWidth}-q${targetQuality}"`;
  if (ifNoneMatch && ifNoneMatch === variantEtag) {
    await cancelSource?.();
    return new NextResponse(null, {
      status: 304,
      headers: {
        ...cacheHeaders,
        ETag: variantEtag,
        'X-Image-Variant': `w=${targetWidth};q=${targetQuality}`,
      },
    });
  }
  const existingCached = getCachedVariant(variantKey);
  if (existingCached) {
    await cancelSource?.();
    return respondWithVariant(existingCached, targetWidth, targetQuality, cacheHeaders, ifNoneMatch);
  }
  const { promise, joined } = runSingleflight(inFlightVariants, variantKey, () =>
    withSharpSemaphore(async () => {
      const srcBuffer = await loadBuffer();
      if (srcBuffer.byteLength > MAX_MEDIA_TRANSFORM_BYTES) {
        throw new MediaSecurityError('Imagen excede el tamaño máximo procesable.', 413);
      }
      const transformed = await sharp(srcBuffer, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
        .rotate()
        .resize({ width: targetWidth, withoutEnlargement: true })
        .webp({ quality: targetQuality })
        .toBuffer();
      recordSharpTransform('media');
      const entry = { buffer: transformed, etag: variantEtag };
      setCachedVariant(variantKey, entry);
      return entry;
    })
  );
  if (joined) {
    await cancelSource?.();
  }
  const variantEntry = await promise;
  return respondWithVariant(variantEntry, targetWidth, targetQuality, cacheHeaders, ifNoneMatch);
}

const PUBLIC_CDN_HEADERS = {
  'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
  'CDN-Cache-Control': 'public, max-age=31536000, immutable',
  'Vercel-CDN-Cache-Control': 'public, max-age=31536000, immutable',
  'X-Content-Type-Options': 'nosniff',
};

const PRIVATE_NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function getContentType(key: string, reportedType?: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.xml')) return 'application/xml; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (
    reportedType &&
    reportedType !== 'application/octet-stream' &&
    !reportedType.includes('html') &&
    !reportedType.includes('svg') &&
    !reportedType.includes('xml') &&
    !reportedType.includes('javascript')
  ) {
    return reportedType;
  }
  return 'application/octet-stream';
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const resolvedParams = await params;
  const pathSegments = resolvedParams.path;

  if (!pathSegments || pathSegments.length < 2) {
    return new NextResponse('Not Found', { status: 404 });
  }

  // S-03: Bloqueo determinista de segmentos de traversal o bytes nulos
  for (const seg of pathSegments) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('..') || seg.includes('\0') || seg.includes('\\')) {
      return new NextResponse('Bad Request', { status: 400 });
    }
  }

  const tenantSlug = pathSegments[0].toLowerCase().trim();
  const folder = pathSegments[1].toLowerCase().trim();
  if (!isTenantSlugAllowedInDeployment(tenantSlug)) {
    return new NextResponse('Forbidden', {
      status: 403,
      headers: PRIVATE_NO_STORE_HEADERS,
    });
  }
  if (!PRIVATE_MEDIA_FOLDERS.has(folder) && !PUBLIC_MEDIA_FOLDERS.has(folder)) {
    return new NextResponse('Not Found', { status: 404 });
  }

  const rawKey = pathSegments.join('/');
  const isPrivate = PRIVATE_MEDIA_FOLDERS.has(folder);

  // S-03 / R4-08: Comprobantes bancarios, mermas, tesorería, fiscales y recibos de nómina requieren firma o sesión Staff con política estricta
  if (isPrivate) {
    const exp = request.nextUrl.searchParams.get('exp');
    const sig = request.nextUrl.searchParams.get('sig');
    if (!verifyPrivateMediaSignature(rawKey, exp, sig)) {
      try {
        const ctx = await requireTenantStaffApi(tenantSlug);
        if (
          !canAccessPrivateMediaFolder(
            {
              role: ctx.staff.role,
              customPermissions: ctx.staff.custom_permissions,
              isSuperAdmin: ctx.isSuperAdmin,
            },
            folder
          )
        ) {
          throw new TenantAuthError('No tienes permisos para este recurso.', 403);
        }
      } catch (err) {
        const status = err instanceof TenantAuthError ? err.statusCode : 401;
        return new NextResponse(status === 403 ? 'Forbidden' : 'Unauthorized', {
          status,
          headers: PRIVATE_NO_STORE_HEADERS,
        });
      }
    }
  }

  const cacheHeaders = isPrivate ? PRIVATE_NO_STORE_HEADERS : PUBLIC_CDN_HEADERS;
  const ifNoneMatch = !isPrivate ? request.headers.get('if-none-match')?.trim() || undefined : undefined;
  const rawW = request.nextUrl.searchParams.get('w');
  const rawQ = request.nextUrl.searchParams.get('q');
  const parsedW = rawW && /^\d+$/.test(rawW) ? Number(rawW) : 0;
  const targetWidth =
    !isPrivate && PUBLIC_MEDIA_FOLDERS.has(folder) && parsedW > 0
      ? snapResponsiveWidth(parsedW)
      : null;
  const targetQuality = clampImageQuality(rawQ && /^\d+$/.test(rawQ) ? Number(rawQ) : undefined);

  if (targetWidth !== null) {
    const variantCacheKey = `${rawKey}:w${targetWidth}:q${targetQuality}`;
    const cachedVariant = getCachedVariant(variantCacheKey);
    if (cachedVariant) {
      return respondWithVariant(cachedVariant, targetWidth, targetQuality, cacheHeaders, ifNoneMatch);
    }
    const inFlight = inFlightVariants.get(variantCacheKey);
    if (inFlight) {
      try {
        const entry = await inFlight;
        return respondWithVariant(entry, targetWidth, targetQuality, cacheHeaders, ifNoneMatch);
      } catch (err) {
        if (err instanceof MediaSecurityError) {
          return new NextResponse(err.message, { status: err.statusCode, headers: PRIVATE_NO_STORE_HEADERS });
        }
        if (isSharpPixelLimitError(err)) {
          return new NextResponse('Image exceeds maximum pixel limit', { status: 413, headers: PRIVATE_NO_STORE_HEADERS });
        }
      }
    }
  }

  const candidateKeys = [rawKey];

  if (rawKey.endsWith('.jpg')) {
    candidateKeys.push(rawKey.replace(/\.jpg$/, '.webp'), rawKey.replace(/\.jpg$/, '.png'));
  } else if (rawKey.endsWith('.webp')) {
    candidateKeys.push(rawKey.replace(/\.webp$/, '.jpg'), rawKey.replace(/\.webp$/, '.png'));
  }

  // 1. Fuente primaria: R2 bucket separado (public vs private) o media-proxy firmado
  try {
    for (const key of candidateKeys) {
      const obj = await getMediaObject({ tenantSlug, folder, key, ifNoneMatch });
      if (obj === null) {
        break;
      }
      if (obj.status === 304) {
        await (obj as { body?: ReadableStream<Uint8Array> | null }).body?.cancel?.().catch(() => {});
        return new NextResponse(null, {
          status: 304,
          headers: {
            ...cacheHeaders,
            ...(obj.etag ? { ETag: obj.etag } : {}),
          },
        });
      }
      if (obj.status === 200) {
        const contentType = getContentType(key, obj.contentType);
        if (targetWidth !== null && TRANSFORMABLE_IMAGE_TYPES.has(contentType)) {
          if (obj.contentLength != null && obj.contentLength > MAX_MEDIA_TRANSFORM_BYTES) {
            await obj.body.cancel().catch(() => {});
            return new NextResponse('Image exceeds max transform size', {
              status: 413,
              headers: PRIVATE_NO_STORE_HEADERS,
            });
          }
          const cleanBaseTag = (obj.etag || `${rawKey.length}`).replace(/[^a-zA-Z0-9._-]/g, '');
          return await buildAndServeVariant({
            loadBuffer: () => readStreamWithByteLimit(obj.body, MAX_MEDIA_TRANSFORM_BYTES),
            cancelSource: async () => {
              await obj.body.cancel().catch(() => {});
            },
            rawKey,
            baseTag: cleanBaseTag,
            targetWidth,
            targetQuality,
            cacheHeaders,
            ifNoneMatch,
          });
        }
        return new NextResponse(obj.body, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            ...cacheHeaders,
            ...getNonImageMediaSecurityHeaders(key, contentType),
            ...(obj.contentLength != null
              ? { 'Content-Length': String(obj.contentLength) }
              : {}),
            ...(!isPrivate && obj.etag ? { ETag: obj.etag } : {}),
          },
        });
      }
      if (obj.status === 502) {
        break;
      }
    }
  } catch (err) {
    if (err instanceof MediaSecurityError) {
      return new NextResponse(err.message, {
        status: err.statusCode,
        headers: PRIVATE_NO_STORE_HEADERS,
      });
    }
    if (isSharpPixelLimitError(err)) {
      return new NextResponse('Image exceeds maximum pixel limit', {
        status: 413,
        headers: PRIVATE_NO_STORE_HEADERS,
      });
    }
    throw err;
  }

  // 2. Fallback local seguro por streaming (sin buffer completo en RAM y con ETag / 304)
  const localMediaRoot = path.resolve(/*turbopackIgnore: true*/ process.cwd(), isPrivate ? '.private-media' : 'public/media');
  for (const key of candidateKeys) {
    const resolvedFilePath = resolveSafeLocalPath(localMediaRoot, key);
    if (!resolvedFilePath) {
      return new NextResponse('Bad Request', { status: 400 });
    }
    try {
      const stats = await fs.stat(/*turbopackIgnore: true*/ resolvedFilePath);
      if (stats.isFile()) {
        const contentType = getContentType(key);
        const localEtag = `W/"${stats.size}-${Math.trunc(stats.mtimeMs)}"`;
        const localHeaders = isPrivate
          ? PRIVATE_NO_STORE_HEADERS
          : {
              'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
              'X-Content-Type-Options': 'nosniff',
              ETag: localEtag,
            };

        if (targetWidth !== null && TRANSFORMABLE_IMAGE_TYPES.has(contentType)) {
          if (stats.size > MAX_MEDIA_TRANSFORM_BYTES) {
            return new NextResponse('Image exceeds max transform size', {
              status: 413,
              headers: PRIVATE_NO_STORE_HEADERS,
            });
          }
          try {
            return await buildAndServeVariant({
              loadBuffer: () => fs.readFile(/*turbopackIgnore: true*/ resolvedFilePath),
              rawKey,
              baseTag: `${stats.size}-${Math.trunc(stats.mtimeMs)}`,
              targetWidth,
              targetQuality,
              cacheHeaders: localHeaders,
              ifNoneMatch,
            });
          } catch (err) {
            if (err instanceof MediaSecurityError) {
              return new NextResponse(err.message, { status: err.statusCode, headers: PRIVATE_NO_STORE_HEADERS });
            }
            if (isSharpPixelLimitError(err)) {
              return new NextResponse('Image exceeds maximum pixel limit', {
                status: 413,
                headers: PRIVATE_NO_STORE_HEADERS,
              });
            }
            throw err;
          }
        }

        if (!isPrivate && ifNoneMatch && ifNoneMatch === localEtag) {
          return new NextResponse(null, {
            status: 304,
            headers: localHeaders,
          });
        }

        const stream = Readable.toWeb(
          createReadStream(/*turbopackIgnore: true*/ resolvedFilePath)
        ) as unknown as ReadableStream<Uint8Array>;

        return new NextResponse(stream, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(stats.size),
            ...getNonImageMediaSecurityHeaders(key, contentType),
            ...localHeaders,
          },
        });
      }
    } catch {
      // Probar siguiente candidato
    }
  }

  return new NextResponse('Image Not Found', { status: 404 });
}
