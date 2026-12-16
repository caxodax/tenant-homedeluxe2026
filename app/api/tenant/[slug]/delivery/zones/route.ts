import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import { assertGlobalStoreAccess, requireTenantStaffApi, TenantAuthError } from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { checkRateLimit, getTrustedClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { DeliveryZoneInputSchema } from '@/lib/plugins/delivery-fleet';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const url = new URL(request.url);
    const showAll = url.searchParams.get('all') === 'true';

    let schema: string;
    if (showAll) {
      const { tenant } = await requireTenantStaffApi(slug, 'orders', 'delivery_fleet');
      schema = tenant.db_schema_name;
    } else {
      const rl = await checkRateLimit(
        `pub-df-zones:${slug.toLowerCase()}:${getTrustedClientIp(request.headers)}`,
        90,
        60_000
      );
      if (!rl.allowed) {
        return rateLimitExceededResponse(rl.resetAt);
      }
      // Resolver tenant público y verificar licencia activa de delivery_fleet (solo zonas activas)
      const tenantRes = await pool.query(
        `SELECT t.id, t.db_schema_name,
                EXISTS (
                  SELECT 1 FROM platform.tenant_plugins tp
                  WHERE tp.tenant_id = t.id AND tp.plugin_id = 'delivery_fleet' AND tp.is_active = true
                ) AS plugin_active
         FROM platform.tenants t
         WHERE t.slug = $1 AND t.status IN ('active', 'trial')`,
        [slug.toLowerCase().trim()]
      );

      if (tenantRes.rowCount === 0) {
        return NextResponse.json({ error: 'Comercio no encontrado' }, { status: 404 });
      }

      if (!tenantRes.rows[0].plugin_active) {
        return NextResponse.json(
          { error: 'El módulo "Delivery & Flota" (delivery_fleet) no está activo en este comercio.', zones: [] },
          { status: 403 }
        );
      }

      schema = tenantRes.rows[0].db_schema_name;
    }

    const zones = await withTenantDb(schema, null, async (client) => {
      const query = showAll
        ? `SELECT * FROM df_zones ORDER BY sort_order ASC, name ASC`
        : `SELECT * FROM df_zones WHERE is_active = true ORDER BY sort_order ASC, name ASC`;
      const res = await client.query(query);
      return res.rows;
    });

    return NextResponse.json(
      {
        success: true,
        zones,
      },
      {
        headers: {
          'Cache-Control': showAll
            ? 'private, no-store'
            : 'public, max-age=60, s-maxage=120, stale-while-revalidate=300',
        },
      }
    );
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching delivery zones:', error);
    return NextResponse.json({ error: 'Error al consultar zonas de delivery' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'settings', 'delivery_fleet');
    assertGlobalStoreAccess(ctx, 'configuración de zonas de delivery');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;
    const body = await request.json();

    const parsed = DeliveryZoneInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos de zona inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const {
      name,
      description,
      center_lat,
      center_lng,
      radius_km,
      rate_primary,
      estimated_time,
      is_active,
      sort_order,
    } = parsed.data;

    const newZone = await withTenantDb(schema, null, async (client) => {
      const res = await client.query(
        `INSERT INTO df_zones (
          name, description, center_lat, center_lng, radius_km, 
          rate_primary, estimated_time, is_active, sort_order
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *`,
        [
          name,
          description || null,
          center_lat ?? null,
          center_lng ?? null,
          radius_km,
          rate_primary,
          estimated_time || '30-45 min',
          is_active !== undefined ? is_active : true,
          sort_order || 0,
        ]
      );
      return res.rows[0];
    });

    await invalidateTenantCache(slug, 'settings');
    return NextResponse.json({
      success: true,
      zone: newZone,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error creating delivery zone:', error);
    return NextResponse.json({ error: 'Error al crear zona de delivery' }, { status: 500 });
  }
}
