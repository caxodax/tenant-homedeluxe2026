import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';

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
    const limit = parseInt(url.searchParams.get('limit') || '100', 10);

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
          COALESCE((SELECT secondary_currency FROM settings WHERE key = 'general' LIMIT 1), 'VES') AS order_secondary_currency,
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

      const values: (string | number)[] = [];
      const conditions: string[] = [];
      if (status) {
        values.push(status);
        conditions.push(`r.status = $${values.length}`);
      }
      if (storeId) {
        values.push(storeId);
        conditions.push(`o.store_id = $${values.length}`);
      }

      if (conditions.length > 0) {
        query += ` WHERE ${conditions.join(' AND ')}`;
      }

      query += ` ORDER BY r.created_at DESC LIMIT $${values.length + 1}`;
      values.push(limit);

      const res = await client.query(query, values);
      const total = Number(res.rows[0]?._total_count ?? 0);
      const rows = res.rows.map(({ _total_count: _ignored, ...rest }) => rest);
      return { rows, total };
    });

    return NextResponse.json({
      success: true,
      dispatches: dispatches.rows,
      pagination: { total: dispatches.total, limit },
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
    const scopedStoreId = await resolveOperationalStoreId(ctx, null, {
      allowConsolidatedForManagers: true,
    });

    const body = await request.json();
    const { order_id, ...dispatchData } = body;

    if (!order_id) {
      return NextResponse.json({ error: 'Se requiere order_id' }, { status: 400 });
    }

    if (scopedStoreId) {
      const ordCheck = await withTenantDb(schema, null, async (client) =>
        client.query(`SELECT store_id FROM orders WHERE id = $1 LIMIT 1`, [order_id])
      );
      if (!ordCheck.rows[0] || ordCheck.rows[0].store_id !== scopedStoreId) {
        return NextResponse.json({ error: 'Pedido fuera del alcance de tu sucursal' }, { status: 403 });
      }
    }

    const res = await pool.query(
      `SELECT platform.rpc_df_create_dispatch($1, $2, $3::jsonb) AS result`,
      [schema, order_id, JSON.stringify(dispatchData)]
    );

    return NextResponse.json({
      success: true,
      dispatch: res.rows[0]?.result,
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
