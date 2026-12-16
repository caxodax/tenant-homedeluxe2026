import { NextRequest, NextResponse } from 'next/server';
import { getCachedTenantShell } from '@/lib/tenant';
import {
  getR2Client,
  getR2PublicBucketName,
  isValidTenantPublicMediaUrl,
  resolveSafeLocalPath,
} from '@/lib/r2';
import { safeExternalFetch } from '@/lib/security/safe-fetch';
import {
  escapeXmlText,
  MAX_ICON_SOURCE_BYTES,
  readStreamWithByteLimit,
  recordSharpTransform,
  runSingleflight,
  SHARP_LIMIT_INPUT_PIXELS,
  withSharpSemaphore,
} from '@/lib/media/sharp-guard';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import fs from 'fs/promises';
import path from 'path';

export const dynamic = 'force-dynamic';

const ALLOWED_ICON_SIZES = new Set([180, 192, 512]);
const ALLOWED_ICON_PURPOSES = new Set(['any', 'maskable', 'apple']);
const MAX_ICON_CACHE_ENTRIES = 64;
const ICON_CACHE_TTL_MS = 15 * 60_000;
const iconCache = new Map<string, { buffer: Buffer; expiresAt: number }>();
const inFlightIcons = new Map<string, Promise<Buffer>>();

function getCachedIcon(key: string): Buffer | null {
  const hit = iconCache.get(key);
  if (!hit) return null;
  if (Date.now() >= hit.expiresAt) {
    iconCache.delete(key);
    return null;
  }
  iconCache.delete(key);
  iconCache.set(key, hit);
  return hit.buffer;
}

function setCachedIcon(key: string, buffer: Buffer): void {
  if (iconCache.has(key)) iconCache.delete(key);
  while (iconCache.size >= MAX_ICON_CACHE_ENTRIES) {
    const oldest = iconCache.keys().next().value;
    if (!oldest) break;
    iconCache.delete(oldest);
  }
  iconCache.set(key, { buffer, expiresAt: Date.now() + ICON_CACHE_TTL_MS });
}

const CACHE_HEADERS = {
  'Content-Type': 'image/png',
  'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
  'CDN-Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
};

async function getLogoBuffer(logoUrl: string, expectedSlug: string): Promise<Buffer | null> {
  try {
    // SEC-03: Bloquea lectura de objetos R2/locales fuera de ${slug}/(logos|branding)
    if (!isValidTenantPublicMediaUrl(logoUrl, expectedSlug, ['logos', 'branding'])) {
      return null;
    }

    // 1. URL externa absoluta (SEC-04: anti-SSRF con resolución DNS post-validación y sin redirects)
    if (logoUrl.startsWith('http://') || logoUrl.startsWith('https://')) {
      const res = await safeExternalFetch(logoUrl, {
        timeoutMs: 4000,
        maxBytes: 5 * 1024 * 1024,
      });
      if (res.ok) {
        return res.body;
      }
      return null;
    }

    // 2. Ruta interna /api/media/
    const cleanKey = logoUrl.startsWith('/api/media/')
      ? logoUrl.replace(/^\/api\/media\//, '').split('?')[0]
      : logoUrl.replace(/^\//, '').split('?')[0];

    const candidateKeys = [cleanKey];
    if (cleanKey.endsWith('.jpg')) {
      candidateKeys.push(cleanKey.replace(/\.jpg$/, '.webp'), cleanKey.replace(/\.jpg$/, '.png'));
    } else if (cleanKey.endsWith('.webp')) {
      candidateKeys.push(cleanKey.replace(/\.webp$/, '.png'), cleanKey.replace(/\.webp$/, '.jpg'));
    }

    // A. Búsqueda en Filesystem local confinada con resolveSafeLocalPath
    const fallbackDirs = [
      path.resolve(process.cwd(), 'public/media'),
      path.resolve(process.cwd(), 'public'),
    ];

    for (const dir of fallbackDirs) {
      for (const k of candidateKeys) {
        const filePath = resolveSafeLocalPath(dir, k);
        if (!filePath) continue;
        try {
          const stats = await fs.stat(/*turbopackIgnore: true*/ filePath);
          if (stats.isFile()) {
            return await fs.readFile(/*turbopackIgnore: true*/ filePath);
          }
        } catch {
          // Continuar
        }
      }
    }

    // B. Búsqueda en Cloudflare R2 (exclusivamente bucket público)
    const s3 = getR2Client('public');
    if (s3) {
      const publicBucket = getR2PublicBucketName();
      for (const k of candidateKeys) {
        try {
          const command = new GetObjectCommand({
            Bucket: publicBucket,
            Key: k,
          });
          const response = await s3.send(command);
          if (response.Body) {
            if (response.ContentLength != null && response.ContentLength > MAX_ICON_SOURCE_BYTES) {
              void response.Body.transformToWebStream().cancel().catch(() => {});
              continue;
            }
            return await readStreamWithByteLimit(
              response.Body.transformToWebStream(),
              MAX_ICON_SOURCE_BYTES
            );
          }
        } catch {
          // Continuar
        }
      }
    }
  } catch (err) {
    console.error('[TenantIconAPI] Error loading logo buffer:', err);
  }

  return null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const { searchParams } = new URL(request.url);

    const rawSizeParam = searchParams.get('size');
    if (rawSizeParam !== null && (!/^\d+$/.test(rawSizeParam) || !ALLOWED_ICON_SIZES.has(Number(rawSizeParam)))) {
      return new NextResponse('Invalid icon size', { status: 400 });
    }
    const size = rawSizeParam ? Number(rawSizeParam) : 192;

    const rawPurposeParam = searchParams.get('purpose');
    if (rawPurposeParam !== null && !ALLOWED_ICON_PURPOSES.has(rawPurposeParam)) {
      return new NextResponse('Invalid icon purpose', { status: 400 });
    }
    const purpose = rawPurposeParam || 'any';

    const shell = await getCachedTenantShell(slug);
    if (!shell) {
      return new NextResponse('Tenant Not Found', { status: 404 });
    }

    const logoUrl = shell.settings?.logo_url || '';
    const iconCacheKey = `${slug.toLowerCase()}:${size}:${purpose}:${logoUrl}`;
    const cached = getCachedIcon(iconCacheKey);
    if (cached) {
      return new NextResponse(new Uint8Array(cached), {
        status: 200,
        headers: CACHE_HEADERS,
      });
    }

    const { promise } = runSingleflight(inFlightIcons, iconCacheKey, async () => {
      let logoBuffer: Buffer | null = null;
      if (logoUrl) {
        logoBuffer = await getLogoBuffer(logoUrl, slug);
      }

      if (!logoBuffer) {
        try {
          const defaultIconPath = path.resolve(process.cwd(), 'public/icons/icon-512.png');
          logoBuffer = await fs.readFile(defaultIconPath);
        } catch {
          logoBuffer = null;
        }
      }

      let canvasBackground: { r: number; g: number; b: number; alpha: number } = {
        r: 0,
        g: 0,
        b: 0,
        alpha: 0,
      };
      let scaleFactor = 0.85;

      if (purpose === 'apple') {
        canvasBackground = { r: 255, g: 255, b: 255, alpha: 1 };
        scaleFactor = 0.8;
      } else if (purpose === 'maskable') {
        canvasBackground = { r: 255, g: 255, b: 255, alpha: 1 };
        scaleFactor = 0.68;
      }

      const generated = await withSharpSemaphore(async () => {
        if (logoBuffer) {
          const innerSize = Math.max(12, Math.round(size * scaleFactor));
          const resizedLogo = await sharp(logoBuffer, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
            .resize(innerSize, innerSize, {
              fit: 'inside',
              withoutEnlargement: false,
              kernel: sharp.kernel.lanczos3,
            })
            .toBuffer();

          const out = await sharp({
            create: {
              width: size,
              height: size,
              channels: 4,
              background: canvasBackground,
            },
          })
            .composite([{ input: resizedLogo, gravity: 'center' }])
            .png({ quality: 95, compressionLevel: 9, adaptiveFiltering: true })
            .toBuffer();
          recordSharpTransform('icon');
          return out;
        }

        const rawInitial =
          Array.from((shell.settings?.business_name || shell.tenant.name || 'M').trim())[0]?.toUpperCase() ||
          'M';
        const safeInitial = escapeXmlText(rawInitial);
        const svgBadge = `
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
        <rect width="${size}" height="${size}" rx="${Math.round(size * 0.22)}" fill="#18181b"/>
        <text x="50%" y="54%" font-family="system-ui, -apple-system, sans-serif" font-weight="900" font-size="${Math.round(size * 0.45)}" fill="#ffffff" dominant-baseline="middle" text-anchor="middle">${safeInitial}</text>
      </svg>
    `;

        const out = await sharp(Buffer.from(svgBadge), { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
          .png()
          .toBuffer();
        recordSharpTransform('icon');
        return out;
      });

      setCachedIcon(iconCacheKey, generated);
      return generated;
    });

    const pngBuffer = await promise;
    return new NextResponse(new Uint8Array(pngBuffer), {
      status: 200,
      headers: CACHE_HEADERS,
    });
  } catch (error) {
    console.error('[TenantIconAPI] Fatal generation error:', error);
    return new NextResponse('Internal Server Error', { status: 500 });
  }
}
