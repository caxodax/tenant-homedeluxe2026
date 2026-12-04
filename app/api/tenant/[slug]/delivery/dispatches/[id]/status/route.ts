import { NextRequest, NextResponse } from 'next/server';
import { assertValidTenantSchema, pool } from '@/lib/db';
import { assertValidUuid, requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const ctx = await requireTenantStaffApi(slug, 'orders', 'delivery_fleet');
    const { tenant, staff, staffProfileId } = ctx;
    assertValidUuid(id, 'ID de despacho');
    const schema = assertValidTenantSchema(tenant.db_schema_name);
    const scopedStoreId = await resolveOperationalStoreId(ctx, null, { allowConsolidatedForManagers: true });

    const dispatchCheck = await pool.query(
      `SELECT o.store_id
       FROM "${schema}".df_dispatch_routes dr
       JOIN "${schema}".orders o ON o.id = dr.order_id
       WHERE dr.id = $1
       LIMIT 1`,
      [id]
    );
    if ((dispatchCheck.rowCount || 0) === 0) {
      return NextResponse.json({ error: 'Despacho no encontrado' }, { status: 404 });
    }
    if (scopedStoreId && dispatchCheck.rows[0].store_id !== scopedStoreId) {
      throw new TenantAuthError('No autorizado para actualizar despachos de otra sucursal', 403);
    }

    const body = await request.json();
    const { status, failure_reason } = body;

    if (!status) {
      return NextResponse.json({ error: 'Se requiere status' }, { status: 400 });
    }

    const actorId = staffProfileId;

    const res = await pool.query(
      `SELECT platform.rpc_df_update_status($1, $2, $3, $4, $5, $6) AS result`,
      [
        schema,
        id,
        status,
        actorId,
        `${staff.role}: ${staff.full_name}`,
        failure_reason || null,
      ]
    );

    return NextResponse.json({
      success: true,
      data: res.rows[0]?.result,
    });
  } catch (error: any) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error updating dispatch status:', error);
    return NextResponse.json(
      { error: error.message || 'Error al actualizar estado del despacho' },
      { status: 500 }
    );
  }
}
