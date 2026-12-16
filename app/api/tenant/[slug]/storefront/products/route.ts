import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { getCachedTenantShell } from '@/lib/tenant';
import { checkRateLimit, getTrustedClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const rl = await checkRateLimit(
      `pub-sf-products:${slug.toLowerCase()}:${getTrustedClientIp(request.headers)}`,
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

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(100, Math.max(6, parseInt(searchParams.get('limit') || '24', 10) || 24));
    const offsetParam = searchParams.get('offset');
    const offset =
      offsetParam !== null
        ? Math.max(0, parseInt(offsetParam, 10) || 0)
        : (page - 1) * limit;
    const categoryName = searchParams.get('category');
    const query = searchParams.get('q')?.trim().toLowerCase() || '';

    const schema = shell.tenant.db_schema_name;
    const bufferUnits = Number(shell.bufferUnits || 0);

    const data = await withTenantDb(schema, null, async (client) => {
      const conditions: string[] = ['p.is_active = true', 'p.deleted_at IS NULL'];
      const values: unknown[] = [];
      let idx = 1;

      if (categoryName && categoryName !== 'all') {
        conditions.push(`c.name = $${idx}`);
        values.push(categoryName);
        idx++;
      }

      if (query) {
        conditions.push(
          `(p.name ILIKE $${idx} OR p.sku ILIKE $${idx} OR p.barcode ILIKE $${idx})`
        );
        values.push(`%${query}%`);
        idx++;
      }

      const whereClause = conditions.join(' AND ');
      const isFoodService = shell.activePlugins.includes('food_service');

      const paginatedValues = [...values, limit, offset];
      const limitIdx = idx++;
      const offsetIdx = idx++;

      const modifierGroupsSql = isFoodService
        ? `, COALESCE(
             (SELECT jsonb_agg(jsonb_build_object(
               'group_id', mg.id,
               'group_name', mg.name,
               'min_select', mg.min_select,
               'max_select', mg.max_select,
               'required', mg.required,
               'options', (
                 SELECT COALESCE(jsonb_agg(jsonb_build_object(
                   'product_id', opt.id,
                   'name', opt.name,
                   'price_primary', COALESCE(opt.price_primary, 0)
                 )), '[]'::jsonb)
                 FROM fs_group_modifiers gm
                 JOIN products opt ON opt.id = gm.product_id
                 WHERE gm.group_id = mg.id AND opt.is_active = true
               )
             ))
             FROM fs_product_groups pg
             JOIN fs_modifier_groups mg ON mg.id = pg.group_id
             WHERE pg.product_id = p.id AND mg.is_active = true),
             '[]'::jsonb
           ) as modifier_groups`
        : `, '[]'::jsonb as modifier_groups`;

      const productsRes = await client.query(
        `WITH paged_products AS (
           SELECT p.id, p.name, p.slug, p.description, p.barcode, p.sku,
                  COALESCE(p.price_primary, 0) AS price_usd,
                  p.current_stock, p.min_stock_alert, p.image_url, p.is_tax_exempt,
                  c.name AS category_name,
                  COALESCE(c.sort_order, 999) AS cat_sort_order,
                  COUNT(*) OVER()::int AS _total_count
           FROM products p
           LEFT JOIN categories c ON p.category_id = c.id AND c.deleted_at IS NULL AND c.is_active = true
           WHERE ${whereClause}
           ORDER BY COALESCE(c.sort_order, 999) ASC, c.name ASC, p.name ASC, p.id ASC
           LIMIT $${limitIdx} OFFSET $${offsetIdx}
         )
         SELECT p.id, p.name, p.slug, p.description, p.barcode, p.sku,
                p.price_usd, p.current_stock, p.min_stock_alert, p.image_url,
                p.is_tax_exempt, p.category_name, p._total_count,
                COALESCE(
                  (SELECT jsonb_agg(jsonb_build_object(
                    'id', pv.id,
                    'name', pv.name,
                    'sku', pv.sku,
                    'attributes', pv.attributes,
                    'price_adjustment_primary', pv.price_adjustment_primary
                  )) FROM product_variants pv WHERE pv.product_id = p.id AND pv.is_active = true),
                  '[]'::jsonb
                ) as variants
                ${modifierGroupsSql}
         FROM paged_products p
         ORDER BY p.cat_sort_order ASC, p.category_name ASC, p.name ASC, p.id ASC`,
        paginatedValues
      );

      let totalCount = Number(productsRes.rows[0]?._total_count ?? 0);
      if (offset > 0 && productsRes.rows.length === 0) {
        const countRes = await client.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total
           FROM products p
           LEFT JOIN categories c ON p.category_id = c.id AND c.deleted_at IS NULL AND c.is_active = true
           WHERE ${whereClause}`,
          values
        );
        totalCount = Number(countRes.rows[0]?.total ?? 0);
      }

      const products = productsRes.rows.map((row: Record<string, unknown>) => {
        const adjusted = Math.max(0, parseFloat(String(row.current_stock || '0')) - bufferUnits);
        const rest = { ...row, current_stock: adjusted.toString() };
        delete (rest as { _total_count?: number })._total_count;
        return rest;
      });

      return {
        products,
        totalCount,
        page,
        offset,
        limit,
        hasMore: offset + products.length < totalCount,
        totalPages: Math.max(1, Math.ceil(totalCount / limit)),
      };
    });

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, max-age=15, s-maxage=30, stale-while-revalidate=60',
      },
    });
  } catch (error) {
    console.error('Error fetching storefront products:', error);
    return NextResponse.json({ error: 'Error al consultar productos' }, { status: 500 });
  }
}
