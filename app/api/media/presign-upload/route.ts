import { NextRequest, NextResponse } from 'next/server';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { getR2Client, R2_BUCKET_NAME } from '@/lib/r2';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const presignSchema = z.object({
  tenant_slug: z.string().min(3).regex(/^[a-z0-9-_]+$/i),
  filename: z.string().min(1).max(255),
  content_type: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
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

    const { tenant_slug, filename, content_type, path } = parsed.data;
    const normalizedSlug = tenant_slug.toLowerCase().trim();

    // S-03: Autenticación obligatoria en TODOS los entornos (sin bypass fuera de production)
    await requireTenantStaffApi(normalizedSlug);

    const sanitized = filename
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '-')
      .replace(/-+/g, '-');

    const key = `${normalizedSlug}/${path}/${Date.now()}-${sanitized}`;

    const s3Client = getR2Client();
    if (!s3Client) {
      return NextResponse.json(
        { error: 'Almacenamiento R2 no configurado' },
        { status: 503 }
      );
    }

    const isPrivate = path === 'proofs';
    const command = new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: key,
      ContentType: content_type,
      CacheControl: isPrivate ? 'private, no-store' : 'public, max-age=31536000, immutable',
    });

    const presignedUrl = await getSignedUrl(s3Client, command, {
      expiresIn: 900,
    });

    const proxyUrl = `/api/media/${key}`;
    const publicUrl =
      !isPrivate && process.env.R2_PUBLIC_DOMAIN
        ? `https://${process.env.R2_PUBLIC_DOMAIN.replace(/^https?:\/\//, '')}/${key}`
        : proxyUrl;

    return NextResponse.json({
      presigned_url: presignedUrl,
      public_url: proxyUrl,
      cdn_url: publicUrl,
      key,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Presign error:', error);
    return NextResponse.json(
      { error: 'Error al generar URL de carga' },
      { status: 500 }
    );
  }
}
