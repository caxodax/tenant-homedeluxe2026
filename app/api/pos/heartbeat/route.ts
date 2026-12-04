import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { tenant_slug, register_id } = body;

    if (!tenant_slug || !register_id) {
      return NextResponse.json(
        { error: 'tenant_slug and register_id are required' },
        { status: 400 }
      );
    }

    // S-02: Solo terminales POS autenticadas del comercio pueden emitir latido
    const { tenant } = await requireTenantStaffApi(String(tenant_slug), 'pos');

    const result = await pool.query(
      `SELECT platform.rpc_record_pos_heartbeat($1)`,
      [tenant.id]
    );

    invalidateTenantCache(tenant.slug, 'settings', 'swr');
    return NextResponse.json(result.rows[0].rpc_record_pos_heartbeat);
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
