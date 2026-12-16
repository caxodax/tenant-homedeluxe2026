import { NextRequest, NextResponse } from 'next/server';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { hasPermission } from '@/lib/auth/rbac';
import {
  canAccessPrivateMediaFolder,
  getR2Client,
  getRequiredPermissionsForPresignPath,
  isFilenameMatchingContentType,
  isPrivateMediaFolder,
  isTenantSlugAllowedInDeployment,
  MediaSecurityError,
  PRESIGN_MAX_BYTES,
  resolvePublicMediaCdnUrl,
  resolveR2BucketForFolder,
} from '@/lib/r2';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const presignSchema = z.object({
  tenant_slug: z.string().min(3).regex(/^[a-z0-9-_]+$/i),
  filename: z.string().min(1).max(255),
  content_type: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  content_length: z.number().int().positive().max(PRESIGN_MAX_BYTES),
  path: z.enum(['products', 'categories', 'logos', 'banners', 'proofs', 'branding']),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = presignSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { tenant_slug, filename, content_type, content_length, path } = parsed.data;
    if (!isFilenameMatchingContentType(filename, content_type)) {
      return NextResponse.json(
        { error: 'La extensión del archivo no coincide con una imagen válida para el tipo MIME declarado.' },
        { status: 400 }
      );
    }

    const normalizedSlug = tenant_slug.toLowerCase().trim();
    if (!isTenantSlugAllowedInDeployment(normalizedSlug)) {
      throw new TenantAuthError('Comercio no autorizado en este deployment.', 403);
    }

    // S-03 / SEC-02 / R4-08: Autenticación obligatoria y verificación RBAC estricto para carpetas privadas
    const ctx = await requireTenantStaffApi(normalizedSlug);
    const allowed = isPrivateMediaFolder(path)
      ? canAccessPrivateMediaFolder(
          {
            role: ctx.staff.role,
            customPermissions: ctx.staff.custom_permissions,
            isSuperAdmin: ctx.isSuperAdmin,
          },
          path
        )
      : getRequiredPermissionsForPresignPath(path).some((perm) =>
          hasPermission(ctx.staff.role, perm, ctx.staff.custom_permissions)
        );
    if (!ctx.isSuperAdmin && !allowed) {
      throw new TenantAuthError('No tienes permisos suficientes para subir activos a esta carpeta.', 403);
    }

    const sanitized = filename
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '-')
      .replace(/-+/g, '-');

    const key = `${normalizedSlug}/${path}/${Date.now()}-${sanitized}`;
    const { visibility, bucket } = resolveR2BucketForFolder(path);

    const s3Client = getR2Client(visibility);
    if (!s3Client) {
      return NextResponse.json(
        { error: 'Almacenamiento R2 no configurado' },
        { status: 503 }
      );
    }

    const isPrivate = visibility === 'private';
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: content_type,
      ContentLength: content_length,
      CacheControl: isPrivate ? 'private, no-store' : 'public, max-age=31536000, immutable',
    });

    const presignedUrl = await getSignedUrl(s3Client, command, {
      expiresIn: 900,
    });

    const proxyUrl = `/api/media/${key}`;
    const publicUrl = resolvePublicMediaCdnUrl(key, path) ?? proxyUrl;

    return NextResponse.json({
      presigned_url: presignedUrl,
      public_url: proxyUrl,
      cdn_url: publicUrl,
      bucket_scope: visibility,
      key,
    });
  } catch (error) {
    if (error instanceof TenantAuthError || error instanceof MediaSecurityError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Presign error:', error);
    return NextResponse.json(
      { error: 'Error al generar URL de carga' },
      { status: 500 }
    );
  }
}
