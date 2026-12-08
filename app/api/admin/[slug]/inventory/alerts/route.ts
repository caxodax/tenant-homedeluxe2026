import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { requireTenantStaffApi, resolveAccessibleStoreScope, TenantAuthError } from '@/lib/auth/tenant-guard';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const schema = ctx.tenant.db_schema_name;
    const scope = await resolveAccessibleStoreScope(ctx, request.nextUrl.searchParams.get('store_id'), {
      allowConsolidated: true,
    });

    const result = await withTenantDb(schema, null, async (client) => {
      const storeFilter = scope.storeIds !== null ? 'AND inv.store_id = ANY($1::uuid[])' : '';
      const paramsList = scope.storeIds !== null ? [scope.storeIds] : [];

      const baseWhere = `
        WHERE s.is_active = true
          ${storeFilter}
          AND p.is_active = true
          AND p.deleted_at IS NULL
          AND p.track_inventory = true
          AND (inv.variant_id IS NULL OR pv.is_active = true)
          AND (inv.quantity + inv.in_transit_quantity) <= inv.min_quantity
      `;

      const [res, countRes] = await Promise.all([
        client.query(
          `SELECT
             p.id,
             CASE WHEN pv.id IS NOT NULL THEN p.name || ' (' || pv.name || ')' ELSE p.name END AS name,
             COALESCE(pv.sku, p.sku) AS sku,
             inv.variant_id,
             inv.store_id,
             s.name AS store_name,
             inv.quantity AS current_stock,
             inv.in_transit_quantity,
             inv.quarantine_quantity,
             inv.min_quantity AS min_stock_alert,
             p.image_url,
             c.name AS category_name
           FROM inventory inv
           JOIN products p ON p.id = inv.product_id
           JOIN stores s ON s.id = inv.store_id
           LEFT JOIN product_variants pv ON pv.id = inv.variant_id
           LEFT JOIN categories c ON c.id = p.category_id
           ${baseWhere}
           ORDER BY (inv.quantity + inv.in_transit_quantity) ASC, p.name ASC
           LIMIT 25`,
          paramsList
        ),
        client.query(
          `SELECT COUNT(*) AS total
           FROM inventory inv
           JOIN products p ON p.id = inv.product_id
           JOIN stores s ON s.id = inv.store_id
           LEFT JOIN product_variants pv ON pv.id = inv.variant_id
           ${baseWhere}`,
          paramsList
        ),
      ]);

      return {
        store_id: scope.mode === 'SINGLE' && scope.storeIds ? scope.storeIds[0] : null,
        store_ids: scope.storeIds,
        count: parseInt(countRes.rows[0]?.total || '0', 10),
        products: res.rows.map((r: {
          id: string;
          name: string;
          sku: string | null;
          variant_id: string | null;
          store_id: string;
          store_name: string | null;
          current_stock: string | number;
          in_transit_quantity: string | number;
          quarantine_quantity: string | number;
          min_stock_alert: string | number;
          image_url: string | null;
          category_name: string | null;
        }) => ({
          id: r.id,
          name: r.name,
          sku: r.sku,
          variant_id: r.variant_id,
          store_id: r.store_id,
          store_name: r.store_name || null,
          current_stock: parseFloat(String(r.current_stock || '0')),
          in_transit_quantity: parseFloat(String(r.in_transit_quantity || '0')),
          quarantine_quantity: parseFloat(String(r.quarantine_quantity || '0')),
          min_stock_alert: parseFloat(String(r.min_stock_alert || '0')),
          image_url: r.image_url,
          category_name: r.category_name,
        })),
      };
    });

    return NextResponse.json(result);
  } catch (err: unknown) {
    if (err instanceof TenantAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    console.error('Error fetching inventory alerts:', err);
    return NextResponse.json({ error: 'Error al consultar alertas de stock' }, { status: 500 });
  }
}
