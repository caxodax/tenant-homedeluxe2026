import { createHmac, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { validateCsrfMutationRequest } from '@/lib/security/csrf';
import { invalidateTenantCache } from '@/lib/tenant';

export const dynamic = 'force-dynamic';

function verifyRevalidateHeaders(request: NextRequest, slug: string): boolean {
  const bearer = request.headers.get('authorization');
  const revSecret = process.env.REVALIDATE_SECRET;
  if (revSecret && revSecret.length >= 16 && bearer && bearer.length === `Bearer ${revSecret}`.length) {
    const a = Buffer.from(bearer);
    const b = Buffer.from(`Bearer ${revSecret}`);
    if (timingSafeEqual(a, b)) return true;
  }

  const sig = request.headers.get('x-marketos-revalidate-sig');
  const ts = Number(request.headers.get('x-marketos-revalidate-ts') || '0');
  const hmacSecret = process.env.REVALIDATE_SECRET || process.env.IMPERSONATION_SECRET || process.env.AUTH_SESSION_SECRET;
  if (!sig || !ts || !hmacSecret || hmacSecret.length < 16) return false;
  if (Math.abs(Date.now() - ts) > 60_000) return false;

  const normalizedSlug = slug.toLowerCase().trim();
  const candidateKeys = [
    hmacSecret,
    createHmac('sha256', hmacSecret).update(`tenant-revalidate:v1:${normalizedSlug}`).digest('hex'),
  ];
  const sigBuf = Buffer.from(sig);
  return candidateKeys.some((key) => {
    const expected = createHmac('sha256', key)
      .update(`revalidate:${normalizedSlug}:${ts}`)
      .digest('hex');
    const expBuf = Buffer.from(expected);
    return sigBuf.length === expBuf.length && timingSafeEqual(sigBuf, expBuf);
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;

    if (!verifyRevalidateHeaders(request, slug)) {
      const csrf = validateCsrfMutationRequest(request, { isExemptPath: () => false });
      if (!csrf.ok) {
        return NextResponse.json({ error: csrf.error }, { status: csrf.status });
      }
      await requireTenantStaffApi(slug, 'settings');
    }

    invalidateTenantCache(slug, 'all', 'immediate');
    return NextResponse.json({ success: true, message: `Cache invalidada para ${slug}` });
  } catch (error: unknown) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: 'Error invalidando cache' }, { status: 500 });
  }
}
