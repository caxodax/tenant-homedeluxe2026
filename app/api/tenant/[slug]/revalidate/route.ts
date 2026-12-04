import { createHmac, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';

export const dynamic = 'force-dynamic';

function verifyRevalidateHeaders(request: NextRequest, slug: string): boolean {
  const bearer = request.headers.get('authorization');
  const revSecret = process.env.REVALIDATE_SECRET;
  if (revSecret && revSecret.length >= 16 && bearer === `Bearer ${revSecret}`) {
    return true;
  }

  const sig = request.headers.get('x-marketos-revalidate-sig');
  const ts = Number(request.headers.get('x-marketos-revalidate-ts') || '0');
  const hmacSecret = process.env.REVALIDATE_SECRET || process.env.IMPERSONATION_SECRET || process.env.AUTH_SESSION_SECRET;
  if (!sig || !ts || !hmacSecret || hmacSecret.length < 16) return false;
  if (Math.abs(Date.now() - ts) > 60_000) return false;

  const expected = createHmac('sha256', hmacSecret)
    .update(`revalidate:${slug.toLowerCase().trim()}:${ts}`)
    .digest('hex');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  return sigBuf.length === expBuf.length && timingSafeEqual(sigBuf, expBuf);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;

    if (!verifyRevalidateHeaders(request, slug)) {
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
