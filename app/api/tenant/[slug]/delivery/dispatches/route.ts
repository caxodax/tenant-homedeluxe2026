import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertValidUuid,
  requireTenantStaffApi,
  resolveAccessibleStoreScope,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { assertStoreInScope } from '@/lib/security/rbac-policy';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'orders', 'delivery_fleet');
    const schema = ctx.tenant.db_schema_name;
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const storeId = await resolveOperationalStoreId(ctx, url.searchParams.get('store_id'), {
      allowConsolidatedForManagers: true,
    });
    const rawLimit = url.searchParams.get('limit');
    if (rawLimit !== null && (!/^\d+$/.test(rawLimit) || Number(rawLimit) < 1)) {
      return NextResponse.json(
        { error: 'El parámetro limit debe ser un entero positivo.' },
        { status: 400 }
      );
    }
    const limit = Math.min(rawLimit ? Number(rawLimit) : 100, 200);
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
    const offset = (page - 1) * limit;

    const dispatches = await withTenantDb(schema, null, async (client) => {
      let query = `
        SELECT 
          r.*,
          COUNT(*) OVER()::int AS _total_count,
          COALESCE(r.customer_name, o.customer_name) AS customer_name,
          COALESCE(r.customer_phone, o.customer_phone) AS customer_phone,
          COALESCE(r.delivery_address, o.delivery_address) AS delivery_address,
          o.order_number,
          o.total_primary AS order_total_primary,
          o.total_secondary AS order_total_secondary,
          COALESCE((SELECT primary_currency FROM settings WHERE key = 'general' LIMIT 1), 'USD') AS order_currency,
          (SELECT NULLIF(trim(secondary_currency), '') FROM settings WHERE key = 'general' LIMIT 1) AS order_secondary_currency,
          d.full_name AS driver_name,
          d.phone AS driver_phone,
          d.license_plate AS driver_plate,
          d.vehicle_type AS driver_vehicle,
          COALESCE(
            (
              SELECT jsonb_agg(
                jsonb_build_object(
                  'product_name', oi.product_name,
                  'quantity', oi.quantity,
                  'unit_price_primary', oi.unit_price_primary,
                  'selected_modifiers', COALESCE(oi.metadata->'selected_modifiers', '[]'::jsonb)
                )
              )
              FROM order_items oi
              WHERE oi.order_id = r.order_id
            ),
            '[]'::jsonb
          ) AS order_items
        FROM df_dispatch_routes r
        LEFT JOIN orders o ON r.order_id = o.id
        LEFT JOIN df_drivers d ON r.driver_id = d.id
      `;

      const baseValues: (string | number)[] = [];
      const conditions: string[] = [];
      if (status) {
        baseValues.push(status);
        conditions.push(`r.status = $${baseValues.length}`);
      }
      if (storeId) {
        baseValues.push(storeId);
        conditions.push(`o.store_id = $${baseValues.length}`);
      }

      const whereSql = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
      query += `${whereSql} ORDER BY r.created_at DESC LIMIT $${baseValues.length + 1} OFFSET $${baseValues.length + 2}`;

      const res = await client.query(query, [...baseValues, limit, offset]);
      let total = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const cntRes = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM df_dispatch_routes r LEFT JOIN orders o ON r.order_id = o.id${whereSql}`,
          baseValues
        );
        total = Number(cntRes.rows[0]?.total ?? 0);
      }
      const rows = res.rows.map(({ _total_count: _ignored, ...rest }) => rest);
      return { rows, total };
    });

    return NextResponse.json({
      success: true,
      dispatches: dispatches.rows,
      pagination: {
        page,
        limit,
        total: dispatches.total,
        totalPages: Math.max(1, Math.ceil(dispatches.total / limit)),
      },
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching dispatches:', error);
    return NextResponse.json({ error: 'Error al consultar despachos' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'orders', 'delivery_fleet');
    const schema = ctx.tenant.db_schema_name;

    const body = await request.json();
    const { order_id, ...dispatchData } = body;

    if (!order_id || typeof order_id !== 'string') {
      return NextResponse.json({ error: 'Se requiere order_id' }, { status: 400 });
    }
    assertValidUuid(order_id, 'order_id');

    const dispatch = await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      const scope = await resolveAccessibleStoreScope(ctx, undefined, { client });
      const ordCheck = await client.query<{ store_id: string | null }>(
        `SELECT store_id FROM orders WHERE id = $1 LIMIT 1`,
        [order_id]
      );
      if ((ordCheck.rowCount || 0) === 0) {
        throw new TenantAuthError('Pedido no encontrado.', 404);
      }
      assertStoreInScope(scope, ordCheck.rows[0].store_id, 'pedido', {
        allowNullForGlobalOnly: true,
      });

      const res = await client.query(
        `SELECT platform.rpc_df_create_dispatch($1, $2, $3::jsonb) AS result`,
        [schema, order_id, JSON.stringify(dispatchData)]
      );
      return res.rows[0]?.result;
    });

    return NextResponse.json({
      success: true,
      dispatch,
    });
  } catch (error: unknown) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error creating dispatch:', error);
    return NextResponse.json(
      { error: 'Error al registrar despacho' },
      { status: 500 }
    );
  }
}
