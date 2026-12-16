import { NextRequest, NextResponse } from 'next/server';
import {
  canAccessPrivateMediaFolder,
  getRequiredPermissionsForPresignPath,
  isPrivateMediaFolder,
  isTenantSlugAllowedInDeployment,
  MediaSecurityError,
  PRIVATE_MEDIA_FOLDERS,
  PUBLIC_MEDIA_FOLDERS,
  putMediaObject,
  resolveSafeLocalPath,
} from '@/lib/r2';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { createProofUploadReceipt, verifyProofUploadToken } from '@/lib/auth/session';
import { checkRateLimit, getTrustedClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { hasPermission } from '@/lib/auth/rbac';
import { pool } from '@/lib/db';
import fs from 'fs/promises';
import path from 'path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import {
  isSharpPixelLimitError,
  SHARP_LIMIT_INPUT_PIXELS,
  withSharpSemaphore,
} from '@/lib/media/sharp-guard';

export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB estricto anti-OOM

const ALLOWED_FOLDERS = new Set([
  ...PUBLIC_MEDIA_FOLDERS,
  ...PRIVATE_MEDIA_FOLDERS,
]);

function detectImageFormat(buf: Buffer): 'jpeg' | 'png' | 'webp' | 'gif' | 'pdf' | null {
  if (buf.length < 5) return null;
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d) {
    return 'pdf';
  }
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'webp';
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'gif';
  return null;
}

export async function POST(request: NextRequest) {
  try {
    // S-03: Límite temprano por Content-Length antes de parsear multipart en RAM
    const declaredLen = Number(request.headers.get('content-length') || '0');
    if (declaredLen > MAX_UPLOAD_BYTES + 256 * 1024) {
      return NextResponse.json(
        { error: 'El archivo excede el tamaño máximo permitido de 5 MB.' },
        { status: 413 }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const rawFolder = ((formData.get('folder') as string) || 'products').trim().toLowerCase();
    const normalizedFolder = rawFolder === 'payment-proofs' ? 'proofs' : rawFolder;
    if (!ALLOWED_FOLDERS.has(normalizedFolder)) {
      return NextResponse.json(
        { error: 'Carpeta multimedia no permitida' },
        { status: 400 }
      );
    }
    const folder = normalizedFolder;
    const rawTenantSlug =
      (formData.get('tenantSlug') as string) || (formData.get('tenantId') as string) || '';
    const tenantSlug = rawTenantSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '');

    if (!tenantSlug) {
      return NextResponse.json(
        { error: 'tenantSlug es requerido para aislar el almacenamiento multimedia' },
        { status: 400 }
      );
    }

    if (!isTenantSlugAllowedInDeployment(tenantSlug)) {
      return NextResponse.json(
        { error: 'Comercio no autorizado en este deployment' },
        { status: 403 }
      );
    }

    if (!file) {
      return NextResponse.json({ error: 'No se proporcionó ningún archivo' }, { status: 400 });
    }

    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'El archivo excede el tamaño máximo permitido de 5 MB.' },
        { status: 413 }
      );
    }

    const isCustomerProof = folder === 'proofs';
    const isPrivateFolder = isPrivateMediaFolder(folder);

    // S-03 / SEC-07 / R2-15: Todas las carpetas públicas y privadas exigen permisos RBAC; proofs exigen rate limit + proofToken efímero o sesión Staff con permiso
    if (!isCustomerProof) {
      const ctx = await requireTenantStaffApi(tenantSlug);
      const allowed = isPrivateFolder
        ? canAccessPrivateMediaFolder(
            {
              role: ctx.staff.role,
              customPermissions: ctx.staff.custom_permissions,
              isSuperAdmin: ctx.isSuperAdmin,
            },
            folder
          )
        : getRequiredPermissionsForPresignPath(folder).some((p) =>
            hasPermission(ctx.staff.role, p, ctx.staff.custom_permissions)
          );
      if (!ctx.isSuperAdmin && !allowed) {
        throw new TenantAuthError('No tienes permisos para este recurso.', 403);
      }
    } else {
      const clientIp = getTrustedClientIp(request.headers);
      const rl = await checkRateLimit(`media-proof:${tenantSlug}:${clientIp}`, 15, 10 * 60_000);
      if (!rl.allowed) {
        return rateLimitExceededResponse(
          rl.resetAt,
          'Demasiadas subidas de comprobantes seguidas. Intenta en unos minutos.'
        );
      }

      const proofToken =
        (formData.get('proofToken') as string | null) ||
        request.headers.get('x-proof-upload-token');

      if (!verifyProofUploadToken(proofToken, tenantSlug)) {
        let staffCtx;
        try {
          staffCtx = await requireTenantStaffApi(tenantSlug);
        } catch (authErr) {
          if (authErr instanceof TenantAuthError && authErr.statusCode === 403) {
            throw authErr;
          }
          return NextResponse.json(
            {
              error:
                'Sesión de carga de comprobante expirada o inválida. Recarga la página e intenta de nuevo.',
            },
            { status: 401 }
          );
        }
        if (
          !canAccessPrivateMediaFolder(
            {
              role: staffCtx.staff.role,
              customPermissions: staffCtx.staff.custom_permissions,
              isSuperAdmin: staffCtx.isSuperAdmin,
            },
            'proofs'
          )
        ) {
          throw new TenantAuthError('No tienes permisos para este recurso.', 403);
        }
      }

      const tRes = await pool.query(
        `SELECT id FROM platform.tenants WHERE slug = $1 AND status IN ('active', 'trial') LIMIT 1`,
        [tenantSlug]
      );
      if (tRes.rowCount === 0) {
        return NextResponse.json({ error: 'Comercio no encontrado o inactivo' }, { status: 404 });
      }
    }

    const bytes = await file.arrayBuffer();
    const rawBuffer = Buffer.from(bytes);

    // S-03: Validación criptográfica por magic bytes (prohibido SVG/HTML/ejecutables/GIF en privadas; PDF solo en 'fiscal' o 'payroll')
    const detectedFormat = detectImageFormat(rawBuffer);
    if (
      !detectedFormat ||
      (isPrivateFolder && detectedFormat === 'gif') ||
      (detectedFormat === 'pdf' && folder !== 'fiscal' && folder !== 'payroll')
    ) {
      return NextResponse.json(
        { error: 'Formato inválido. Solo se aceptan imágenes JPG/PNG/WebP (o PDF en documentos fiscales y nómina).' },
        { status: 415 }
      );
    }

    const sanitizedName = file.name.toLowerCase().replace(/[^a-z0-9.-]/g, '_');
    const baseName = sanitizedName.replace(/\.[^.]+$/, '') || 'asset';
    let finalBuffer: Buffer = rawBuffer;
    let finalContentType = detectedFormat === 'pdf' ? 'application/pdf' : `image/${detectedFormat}`;
    let filename = `${Date.now()}-${baseName}.${detectedFormat === 'jpeg' ? 'jpg' : detectedFormat}`;

    // Evitar doble/triple compresión WebP o pasar PDF a sharp
    const alreadyCompactWebp = detectedFormat === 'webp' && rawBuffer.length <= 512 * 1024;
    if (detectedFormat !== 'gif' && detectedFormat !== 'pdf' && !alreadyCompactWebp) {
      const isBanner = folder === 'banners';
      const maxDimension = isPrivateFolder ? 1280 : isBanner ? 2048 : 1600;
      const quality = isPrivateFolder ? 80 : isBanner ? 92 : 85;

      finalBuffer = await withSharpSemaphore(() =>
        sharp(rawBuffer, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
          .rotate()
          .resize({
            width: maxDimension,
            height: maxDimension,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({ quality })
          .toBuffer()
      );

      finalContentType = 'image/webp';
      filename = `${Date.now()}-${baseName}.webp`;
    }

    const storageKey = `${tenantSlug}/${folder}/${filename}`;
    const relativeUrl = `/api/media/${storageKey}`;

    const uploadResult = await putMediaObject({
      tenantSlug,
      folder,
      key: storageKey,
      body: finalBuffer,
      contentType: finalContentType,
      cacheControl: isPrivateFolder
        ? 'private, no-store'
        : 'public, max-age=31536000, immutable',
    });

    // S-03 / G-04: Solo escribir en disco local si R2/proxy NO están disponibles (y privadas en .private-media)
    if (!uploadResult.stored) {
      const localRoot = path.resolve(/*turbopackIgnore: true*/ process.cwd(), isPrivateFolder ? '.private-media' : 'public/media');
      const targetPath = resolveSafeLocalPath(localRoot, storageKey);
      if (!targetPath) {
        return NextResponse.json({ error: 'Ruta de destino inválida' }, { status: 400 });
      }
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, finalBuffer);
    }

    const fileHash = createHash('sha256').update(rawBuffer).digest('hex');

    return NextResponse.json({
      success: true,
      url: relativeUrl,
      filename,
      file_hash: fileHash,
      proof_receipt: createProofUploadReceipt(tenantSlug, relativeUrl, fileHash),
      size_bytes: finalBuffer.length,
      optimized: finalBuffer.length < rawBuffer.length,
      original_bytes: rawBuffer.length,
      storage: uploadResult.stored ? uploadResult.backend : 'local_filesystem',
      bucket_scope: uploadResult.visibility,
    });
  } catch (error: unknown) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof MediaSecurityError) {
      return NextResponse.json(
        { error: error.statusCode < 500 ? error.message : 'Error procesando el archivo multimedia' },
        { status: error.statusCode }
      );
    }
    if (isSharpPixelLimitError(error)) {
      return NextResponse.json(
        { error: 'La imagen excede el límite máximo de dimensiones permitido (25 MP).' },
        { status: 413 }
      );
    }
    console.error('Error en /api/media/upload:', error);
    return NextResponse.json(
      { error: 'Error procesando el archivo multimedia' },
      { status: 500 }
    );
  }
}
