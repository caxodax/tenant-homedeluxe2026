import { NextRequest, NextResponse } from 'next/server';
import { pool, withTenantDb } from '@/lib/db';
import { checkRateLimit, getTrustedClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  return handleResolveZone(request, params);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  return handleResolveZone(request, params);
}

async function handleResolveZone(
  request: NextRequest,
  paramsPromise: Promise<{ slug: string }>
) {
  try {
    const { slug } = await paramsPromise;
    const rl = await checkRateLimit(
      `pub-df-resolve:${slug.toLowerCase()}:${getTrustedClientIp(request.headers)}`,
      60,
      60_000
    );
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.resetAt);
    }
    let lat: number | null = null;
    let lng: number | null = null;

    if (request.method === 'POST') {
      try {
        const body = await request.json();
        lat = body.lat !== undefined ? Number(body.lat) : (body.latitude !== undefined ? Number(body.latitude) : null);
        lng = body.lng !== undefined ? Number(body.lng) : (body.longitude !== undefined ? Number(body.longitude) : null);
      } catch {
        // Fallback to URL search params if body parsing fails
      }
    }

    if (lat === null || lng === null) {
      const url = new URL(request.url);
      const latParam = url.searchParams.get('lat') || url.searchParams.get('latitude');
      const lngParam = url.searchParams.get('lng') || url.searchParams.get('longitude');
      if (latParam && lngParam) {
        lat = parseFloat(latParam);
        lng = parseFloat(lngParam);
      }
    }

    if (
      lat === null ||
      lng === null ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return NextResponse.json(
        { error: 'Coordenadas inválidas. Se requieren latitud y longitud numéricas en rango válido.' },
        { status: 400 }
      );
    }

    const tenantRes = await pool.query(
      `SELECT t.db_schema_name,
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
        { error: 'El módulo "Delivery & Flota" (delivery_fleet) no está activo en este comercio.' },
        { status: 403 }
      );
    }

    const schema = tenantRes.rows[0].db_schema_name;

    // Llamada a la RPC nativa en PostgreSQL (Haversine < 2ms) bajo sesión role_tenant_* scoped
    const rpcRes = await withTenantDb(schema, null, (client) =>
      client.query(`SELECT platform.rpc_df_resolve_zone($1, $2, $3) AS zone`, [schema, lat, lng])
    );

    const zone = rpcRes.rows[0]?.zone || null;

    return NextResponse.json(
      {
        success: true,
        found: zone !== null,
        zone,
        coordinates: { lat, lng },
      },
      {
        headers: {
          'Cache-Control':
            request.method === 'GET' ? 'public, max-age=30, s-maxage=60' : 'private, no-store',
        },
      }
    );
  } catch (error) {
    console.error('Error resolving delivery zone:', error);
    return NextResponse.json({ error: 'Error al resolver zona de delivery' }, { status: 500 });
  }
}
