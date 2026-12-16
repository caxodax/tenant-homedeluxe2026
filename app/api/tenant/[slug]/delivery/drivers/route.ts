import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertGlobalStoreAccess, requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { DeliveryDriverInputSchema } from '@/lib/plugins/delivery-fleet';
import { getErrorCode } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const { tenant } = await requireTenantStaffApi(slug, 'orders', 'delivery_fleet');
    const schema = tenant.db_schema_name;
    const sp = request.nextUrl.searchParams;
    const page = Math.max(1, parseInt(sp.get('page') || '1', 10) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(sp.get('limit') || '200', 10) || 200));
    const offset = (page - 1) * limit;

    const { drivers, total } = await withTenantDb(schema, null, async (client) => {
      const res = await client.query(
        `SELECT d.*, z.name AS home_zone_name, COUNT(*) OVER()::int AS _total_count
         FROM df_drivers d
         LEFT JOIN df_zones z ON d.home_zone_id = z.id
         ORDER BY d.is_active DESC, d.full_name ASC
         LIMIT $1 OFFSET $2`,
        [limit, offset]
      );
      let totalCount = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const cnt = await client.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM df_drivers`);
        totalCount = Number(cnt.rows[0]?.total ?? 0);
      }
      const rows = res.rows.map(({ _total_count: _ignored, ...rest }) => rest);
      return { drivers: rows, total: totalCount };
    });

    return NextResponse.json({
      success: true,
      drivers,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching drivers:', error);
    return NextResponse.json({ error: 'Error al consultar motorizados' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'settings', 'delivery_fleet');
    assertGlobalStoreAccess(ctx, 'gestión de flota de repartidores');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;
    const body = await request.json();

    const parsed = DeliveryDriverInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos de motorizado inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const {
      full_name,
      id_document,
      license_plate,
      phone,
      home_zone_id,
      vehicle_type,
      is_active,
      notes,
    } = parsed.data;

    const newDriver = await withTenantDb(schema, null, async (client) => {
      const res = await client.query(
        `INSERT INTO df_drivers (
          full_name, id_document, license_plate, phone, 
          home_zone_id, vehicle_type, is_active, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *`,
        [
          full_name,
          id_document.trim(),
          license_plate.toUpperCase().trim(),
          phone.trim(),
          home_zone_id || null,
          vehicle_type || 'motorcycle',
          is_active !== undefined ? is_active : true,
          notes || null,
        ]
      );
      return res.rows[0];
    });

    return NextResponse.json({
      success: true,
      driver: newDriver,
    });
  } catch (error: unknown) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    if (getErrorCode(error) === '23505') {
      return NextResponse.json(
        { error: 'Ya existe un repartidor registrado con este documento de identidad.' },
        { status: 409 }
      );
    }
    console.error('Error creating driver:', error);
    return NextResponse.json({ error: 'Error al registrar repartidor' }, { status: 500 });
  }
}
