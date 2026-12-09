import { NextRequest, NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import {
  getR2Client,
  R2_BUCKET_NAME,
  resolveSafeLocalPath,
  verifyPrivateMediaSignature,
} from '@/lib/r2';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { hasPermission, type TenantPermission } from '@/lib/auth/rbac';
import fs from 'fs/promises';
import path from 'path';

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

const PRIVATE_FOLDER_PERMISSIONS: Record<string, TenantPermission[]> = {
  proofs: ['orders', 'appointments'],
  'payment-proofs': ['orders', 'appointments'],
  payroll: ['finance'],
  treasury: ['finance', 'pos'],
  shrinkages: ['inventory'],
  fiscal: ['finance', 'orders', 'pos'],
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
    !reportedType.includes('svg')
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
  const rawKey = pathSegments.join('/');
  const allowedPerms = Object.hasOwn(PRIVATE_FOLDER_PERMISSIONS, folder)
    ? PRIVATE_FOLDER_PERMISSIONS[folder]
    : null;
  const isPrivate = allowedPerms !== null;

  // S-03: Comprobantes bancarios, mermas, tesorería y recibos de nómina requieren firma o sesión Staff
  if (allowedPerms) {
    const exp = request.nextUrl.searchParams.get('exp');
    const sig = request.nextUrl.searchParams.get('sig');
    if (!verifyPrivateMediaSignature(rawKey, exp, sig)) {
      try {
        const ctx = await requireTenantStaffApi(tenantSlug);
        if (
          !ctx.isSuperAdmin &&
          !allowedPerms.some((p) => hasPermission(ctx.staff.role, p, ctx.staff.custom_permissions))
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
  const candidateKeys = [rawKey];

  if (rawKey.endsWith('.jpg')) {
    candidateKeys.push(rawKey.replace(/\.jpg$/, '.webp'), rawKey.replace(/\.jpg$/, '.png'));
  } else if (rawKey.endsWith('.webp')) {
    candidateKeys.push(rawKey.replace(/\.webp$/, '.jpg'), rawKey.replace(/\.webp$/, '.png'));
  }

  // 1. Fuente primaria: Cloudflare R2
  const s3 = getR2Client();
  if (s3) {
    for (const key of candidateKeys) {
      try {
        const command = new GetObjectCommand({
          Bucket: R2_BUCKET_NAME,
          Key: key,
        });

        const response = await s3.send(command);

        if (!isPrivate && response.ETag && request.headers.get('if-none-match') === response.ETag) {
          void response.Body?.transformToWebStream().cancel().catch(() => {});
          return new NextResponse(null, {
            status: 304,
            headers: {
              ...cacheHeaders,
              ETag: response.ETag,
            },
          });
        }

        if (response.Body) {
          const contentType = getContentType(key, response.ContentType);
          const stream = response.Body.transformToWebStream();

          return new NextResponse(stream, {
            status: 200,
            headers: {
              'Content-Type': contentType,
              ...cacheHeaders,
              ...(response.ContentLength != null
                ? { 'Content-Length': String(response.ContentLength) }
                : {}),
              ...(!isPrivate && response.ETag ? { ETag: response.ETag } : {}),
            },
          });
        }
      } catch {
        // Probar siguiente candidato
      }
    }
  }

  // 2. Fallback local seguro (archivos privados fuera de public/ para impedir bypass estático)
  const localMediaRoot = path.resolve(/*turbopackIgnore: true*/ process.cwd(), isPrivate ? '.private-media' : 'public/media');
  for (const key of candidateKeys) {
    const resolvedFilePath = resolveSafeLocalPath(localMediaRoot, key);
    if (!resolvedFilePath) {
      return new NextResponse('Bad Request', { status: 400 });
    }
    try {
      const stats = await fs.stat(/*turbopackIgnore: true*/ resolvedFilePath);
      if (stats.isFile()) {
        const fileBuffer = await fs.readFile(/*turbopackIgnore: true*/ resolvedFilePath);
        const contentType = getContentType(key);
        return new NextResponse(fileBuffer, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            ...(isPrivate
              ? PRIVATE_NO_STORE_HEADERS
              : {
                  'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
                  'X-Content-Type-Options': 'nosniff',
                }),
          },
        });
      }
    } catch {
      // Probar siguiente candidato
    }
  }

  return new NextResponse('Image Not Found', { status: 404 });
}
