import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { fetchTenantPaymentMethods } from '@/lib/payment-methods';
import { requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { DEFAULT_BILLING_POLICY } from '@/lib/fiscal/types';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;

    // S-02: Prohibido silenciar el 401 — el catálogo interno POS es exclusivo para personal autenticado
    const ctx = await requireTenantStaffApi(slug, 'pos');
    const resolvedStoreId = await resolveOperationalStoreId(
      ctx,
      request.nextUrl.searchParams.get('store_id')
    );
    const { db_schema_name, name } = ctx.tenant;
    const activePlugins = ctx.activePlugins;

    const data = await withTenantDb(db_schema_name, null, async (client) => {
      let activeStoreId = resolvedStoreId;
      if (!activeStoreId) {
        const storeRes = await client.query(`
          SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1
        `);
        activeStoreId = storeRes.rows[0]?.id || null;
      }

      const isFoodServiceActive = activePlugins.includes('food_service');
      const isInventoryBatchesActive = activePlugins.includes('inventory_batches');
      const modifierGroupsSql = isFoodServiceActive
        ? `, COALESCE(
             (SELECT jsonb_agg(jsonb_build_object(
               'group_id', mg.id,
               'group_name', mg.name,
               'min_select', mg.min_select,
               'max_select', mg.max_select,
               'required', mg.required,
               'options', (
                 SELECT jsonb_agg(jsonb_build_object(
                   'product_id', opt.id,
                   'name', opt.name,
                   'price_primary', opt.price_primary
                 ))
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

      const invCte = `
        WITH inv_agg AS (
          SELECT product_id, COALESCE(SUM(quantity), 0) AS qty
          FROM inventory
          ${activeStoreId ? 'WHERE store_id = $1' : ''}
          GROUP BY product_id
        ),
        inv_any AS (
          SELECT DISTINCT product_id FROM inventory
        )
      `;

      const pRes = await client.query(
        `
        ${invCte}
        SELECT 
          p.id, 
          p.name, 
          p.sku, 
          p.barcode,
          p.description,
          fn_effective_product_price(
            p.price_primary, spo.price_override, spo.promo_price_primary, spo.promo_starts_at, spo.promo_ends_at
          ) as price_primary, 
          fn_effective_product_price(
            p.price_primary, spo.price_override, spo.promo_price_primary, spo.promo_starts_at, spo.promo_ends_at
          ) as price_usd,
          CASE
            WHEN spo.promo_price_primary IS NOT NULL
             AND (spo.promo_starts_at IS NULL OR now() >= spo.promo_starts_at)
             AND (spo.promo_ends_at IS NULL OR now() <= spo.promo_ends_at)
            THEN spo.promo_ends_at
            ELSE NULL
          END as promo_ends_at,
          COALESCE(
            inv_agg.qty,
            CASE WHEN inv_any.product_id IS NOT NULL THEN 0.000 ELSE p.current_stock END
          ) as current_stock,
          p.min_stock_alert, 
          p.category_id,
          c.name as category_name,
          p.image_url,
          p.is_tax_exempt,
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
          ${isInventoryBatchesActive ? `,
          CASE WHEN ibs.product_id IS NULL THEN NULL ELSE jsonb_build_object(
            'is_batch_tracked', ibs.is_batch_tracked,
            'dispatch_strategy', ibs.dispatch_strategy,
            'require_batch_selection', ibs.require_batch_selection,
            'block_expired_sales', ibs.block_expired_sales
          ) END as batch_settings` : ''}
        FROM products p
        LEFT JOIN categories c ON c.id = p.category_id
        LEFT JOIN inv_agg ON inv_agg.product_id = p.id
        LEFT JOIN inv_any ON inv_any.product_id = p.id
        LEFT JOIN store_product_overrides spo ON spo.product_id = p.id ${activeStoreId ? 'AND spo.store_id = $1' : 'AND false'}
        ${isInventoryBatchesActive ? 'LEFT JOIN ib_product_settings ibs ON ibs.product_id = p.id' : ''}
        WHERE p.is_active = true 
          AND p.deleted_at IS NULL
          AND COALESCE(spo.is_available, true) = true
          ${
            activeStoreId
              ? `AND (
                  NOT EXISTS (SELECT 1 FROM store_product_scopes sps WHERE sps.product_id = p.id)
                  OR EXISTS (SELECT 1 FROM store_product_scopes sps WHERE sps.product_id = p.id AND sps.store_id = $1)
                )`
              : ''
          }
        ORDER BY p.name ASC
      `,
        activeStoreId ? [activeStoreId] : []
      );

      const sRes = await client.query(`
        SELECT business_name, logo_url, primary_color, secondary_color, accent_color,
               primary_currency, exchange_rate, secondary_currency, value
        FROM settings
        WHERE key = 'general'
        LIMIT 1
      `);

      const pmRows = await fetchTenantPaymentMethods(client, {
        activePlugins,
        onlyActive: true,
        channel: 'pos',
      });

      const catRes = await client.query(`
        SELECT id, name
        FROM categories
        WHERE is_active = true AND deleted_at IS NULL
        ORDER BY name ASC
      `);

      let deliveryZones: Array<{
        id: string;
        name: string;
        description: string | null;
        rate_primary: number;
        estimated_time: string;
      }> = [];

      let fsTables: Array<{
        id: string;
        label: string;
        status: string;
        seats: number;
      }> = [];
      let daily86Ids: string[] = [];
      let salesReps: Array<{ id: string; full_name: string }> = [];

      if (activePlugins.includes('delivery_fleet')) {
        const dzRes = await client.query(
          `
          SELECT id, name, description, rate_primary, estimated_time, store_id
          FROM df_zones
          WHERE is_active = true
            ${activeStoreId ? 'AND (store_id IS NULL OR store_id = $1)' : ''}
          ORDER BY sort_order ASC, name ASC
        `,
          activeStoreId ? [activeStoreId] : []
        );
        deliveryZones = dzRes.rows;
      }

      if (activePlugins.includes('sales_team')) {
        const repsRes = await client.query(`
          SELECT id, full_name
          FROM staff_profiles
          WHERE role = 'SALES_REP' AND is_active = true
          ORDER BY full_name ASC
        `);
        salesReps = repsRes.rows;
      }

      if (activePlugins.includes('food_service')) {
        const [tablesRes, d86Res] = await Promise.all([
          client.query(
            `
            SELECT t.id, t.label, t.status, t.seats
            FROM fs_tables t
            LEFT JOIN fs_zones z ON z.id = t.zone_id
            WHERE t.is_active = true
              ${activeStoreId ? 'AND COALESCE(t.store_id, z.store_id) = $1' : ''}
            ORDER BY t.label ASC
          `,
            activeStoreId ? [activeStoreId] : []
          ),
          client.query(
            `
            SELECT product_id
            FROM fs_daily_86
            WHERE service_date = CURRENT_DATE AND is_86 = true
              ${activeStoreId ? 'AND store_id = $1' : ''}
          `,
            activeStoreId ? [activeStoreId] : []
          ),
        ]);
        fsTables = tablesRes.rows;
        daily86Ids = d86Res.rows.map((r: { product_id: string }) => r.product_id);
      }

      return {
        products: pRes.rows,
        settings: sRes.rows[0] ?? null,
        store_id: activeStoreId,
        payment_methods: pmRows,
        categories: catRes.rows,
        delivery_zones: deliveryZones,
        is_delivery_active: activePlugins.includes('delivery_fleet'),
        is_food_service_active: activePlugins.includes('food_service'),
        food_service_tables: fsTables,
        daily_86_ids: daily86Ids,
        sales_reps: salesReps,
        is_sales_team_active: activePlugins.includes('sales_team'),
        is_credit_cxc_active: activePlugins.includes('credit_cxc'),
        is_inventory_batches_active: isInventoryBatchesActive,
      };
    });

    return NextResponse.json({
      products: data.products,
      categories: data.categories,
      payment_methods: data.payment_methods,
      delivery_zones: data.delivery_zones,
      is_delivery_active: data.is_delivery_active,
      is_food_service_active: data.is_food_service_active,
      food_service_tables: data.food_service_tables,
      daily_86_ids: data.daily_86_ids,
      sales_reps: data.sales_reps,
      is_sales_team_active: data.is_sales_team_active,
      is_credit_cxc_active: data.is_credit_cxc_active,
      is_inventory_batches_active: data.is_inventory_batches_active,
      store_id: data.store_id,
      business_name: data.settings?.business_name || name || 'Comercio',
      logo_url: data.settings?.logo_url || null,
      primary_color: data.settings?.primary_color || null,
      secondary_color: data.settings?.secondary_color || null,
      accent_color: data.settings?.accent_color || null,
      currency: data.settings?.primary_currency || 'USD',
      exchange_rate: data.settings?.exchange_rate ? Number(data.settings.exchange_rate) : null,
      secondary_currency: data.settings?.secondary_currency || 'VES',
      tax_settings: data.settings?.value?.taxes || {
        tax_enabled: true,
        tax_rate: 16.0,
        prices_include_tax: false,
      },
      discount_settings: data.settings?.value?.discounts || {
        allow_stacked: false,
        presets: [],
      },
      billing_policy: {
        ...DEFAULT_BILLING_POLICY,
        ...(data.settings?.value?.billing_policy || {}),
      },
      tables_enabled: data.settings?.value?.features?.tables_enabled !== false,
      features: data.settings?.value?.features || {
        tables_enabled: true,
        recipes_enabled: false,
      },
    });
  } catch (error: unknown) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching POS products:', error);
    return NextResponse.json(
      { error: 'Failed to fetch products for POS' },
      { status: 500 }
    );
  }
}
