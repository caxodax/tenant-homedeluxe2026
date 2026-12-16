import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { checkRateLimit, getTrustedClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';

const SLUG_RE = /^[a-z0-9_-]{2,64}$/i;
const REGISTER_ID_RE = /^[A-Za-z0-9_:-]{2,64}$/;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const rawSlug = typeof body?.tenant_slug === 'string' ? body.tenant_slug.trim() : '';
    const rawRegisterId = typeof body?.register_id === 'string' ? body.register_id.trim() : '';

    if (!SLUG_RE.test(rawSlug) || !REGISTER_ID_RE.test(rawRegisterId)) {
      return NextResponse.json(
        { error: 'tenant_slug y register_id válidos son requeridos' },
        { status: 400 }
      );
    }

    // S-02: Solo terminales POS autenticadas del comercio pueden emitir latido
    const { tenant } = await requireTenantStaffApi(rawSlug, 'pos');
    const rl = await checkRateLimit(
      `pos-hb:${tenant.slug}:${rawRegisterId}:${getTrustedClientIp(request.headers)}`,
      30,
      60_000
    );
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.resetAt);
    }

    const result = await pool.query(
      `SELECT platform.rpc_record_pos_heartbeat($1)`,
      [tenant.id]
    );

    // PERF-04: Invalidar únicamente el tag de latido sin borrar la caché global
    invalidateTenantCache(tenant.slug, 'heartbeat', 'swr');
    return NextResponse.json(result.rows[0].rpc_record_pos_heartbeat, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Heartbeat error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
