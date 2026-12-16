import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  getCachedStorefrontOverlay,
  getCachedStorefrontStores,
  getCachedTenantShell,
} from '@/lib/tenant';
import { checkRateLimit, getTrustedClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const rl = await checkRateLimit(
      `pub-sf-overlay:${slug.toLowerCase()}:${getTrustedClientIp(request.headers)}`,
      120,
      60_000
    );
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.resetAt);
    }
    const shell = await getCachedTenantShell(slug);
    if (!shell || shell.tenant.storefront_enabled === false) {
      return NextResponse.json({ error: 'Vitrina no disponible' }, { status: 404 });
    }

    const rawStoreId = request.nextUrl.searchParams.get('store_id')?.trim() || null;
    const requestedStoreId = rawStoreId && UUID_RE.test(rawStoreId) ? rawStoreId : null;
    const schema = shell.tenant.db_schema_name;

    const stores = await getCachedStorefrontStores(slug, schema);
    let storeId: string | null = null;
    let storeTimezone: string | null = null;

    if (requestedStoreId) {
      const matched = stores.find((s) => s.id === requestedStoreId);
      if (matched) {
        storeId = matched.id;
        storeTimezone = matched.timezone ?? null;
      } else {
        // Solo validar DARK_STORE u otras sedes activas en BD para evitar cache-key DoS con UUIDs arbitrarios
        const darkStore = await withTenantDb(schema, null, async (client) => {
          const checkRes = await client.query<{ id: string; timezone: string | null }>(
            `SELECT id, timezone FROM stores WHERE id = $1 AND is_active = true AND store_type <> 'WAREHOUSE_HUB' LIMIT 1`,
            [requestedStoreId]
          );
          return checkRes.rows[0] ?? null;
        });
        if (darkStore) {
          storeId = darkStore.id;
          storeTimezone = darkStore.timezone ?? null;
        }
      }
    }

    if (!storeId && stores[0]) {
      storeId = stores[0].id;
      storeTimezone = stores[0].timezone ?? null;
    }

    if (!storeId) {
      return NextResponse.json({
        store_id: null,
        unavailable_product_ids: [],
        excluded_product_ids: [],
        daily_86_product_ids: [],
        price_overrides: {},
        promo_ends_at_by_product: {},
        stock_by_product: {},
        buffer_units: shell.bufferUnits,
      });
    }

    const overlay = await getCachedStorefrontOverlay(
      slug,
      schema,
      storeId,
      storeTimezone,
      shell.bufferUnits
    );

    const rawIdsParam = request.nextUrl.searchParams.get('ids')?.trim() || '';
    const requestedIds = rawIdsParam
      ? rawIdsParam
          .split(',')
          .map((id) => id.trim())
          .filter((id) => UUID_RE.test(id))
          .slice(0, 200)
      : [];

    if (requestedIds.length > 0) {
      const idSet = new Set(requestedIds);
      const priceOverrides: Record<string, number> = {};
      for (const [pid, val] of Object.entries(overlay.price_overrides)) {
        if (idSet.has(pid)) priceOverrides[pid] = val;
      }
      const promoEndsAt: Record<string, string> = {};
      for (const [pid, val] of Object.entries(overlay.promo_ends_at_by_product)) {
        if (idSet.has(pid)) promoEndsAt[pid] = val;
      }
      const stockByProduct: Record<string, number> = {};
      for (const [pid, val] of Object.entries(overlay.stock_by_product)) {
        if (idSet.has(pid)) stockByProduct[pid] = val;
      }
      return NextResponse.json(
        {
          ...overlay,
          unavailable_product_ids: overlay.unavailable_product_ids.filter((id) => idSet.has(id)),
          excluded_product_ids: overlay.excluded_product_ids.filter((id) => idSet.has(id)),
          daily_86_product_ids: overlay.daily_86_product_ids.filter((id) => idSet.has(id)),
          price_overrides: priceOverrides,
          promo_ends_at_by_product: promoEndsAt,
          stock_by_product: stockByProduct,
        },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
          },
        }
      );
    }

    return NextResponse.json(overlay, {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    });
  } catch (err) {
    console.error('Error fetching storefront store overlay:', err);
    return NextResponse.json({ error: 'Error al consultar disponibilidad por sede' }, { status: 500 });
  }
}
