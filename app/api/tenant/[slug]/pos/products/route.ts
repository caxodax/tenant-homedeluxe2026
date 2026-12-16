import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  buildTenantPaymentMethods,
  type PaymentMethodConfig,
  type RawPaymentMethodRow,
} from '@/lib/payment-methods';
import {
  requireTenantStaffApi,
  resolveOperationalStoreId,
  TenantAuthError,
  UUID_REGEX,
} from '@/lib/auth/tenant-guard';
import { DEFAULT_BILLING_POLICY } from '@/lib/fiscal/types';

export const dynamic = 'force-dynamic';

const ISO_TS_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function decodePosCursor(raw: string | null): { name: string; id: string } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw.trim(), 'base64url').toString('utf8')) as {
      n?: unknown;
      id?: unknown;
    };
    if (
      parsed &&
      typeof parsed.n === 'string' &&
      typeof parsed.id === 'string' &&
      UUID_REGEX.test(parsed.id)
    ) {
      return { name: parsed.n, id: parsed.id };
    }
  } catch {
    // ignore malformed cursor
  }
  return null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;

    // S-02: Prohibido silenciar el 401 — el catálogo interno POS es exclusivo para personal autenticado
    const ctx = await requireTenantStaffApi(slug, 'pos');
    const sp = request.nextUrl.searchParams;
    const resolvedStoreId = await resolveOperationalStoreId(ctx, sp.get('store_id'));
    const q = (sp.get('q') || '').trim();
    const categoryId = (sp.get('category_id') || '').trim();
    const updatedSinceRaw = (sp.get('updated_since') || '').trim();
    const updatedSince =
      updatedSinceRaw && !Number.isNaN(Date.parse(updatedSinceRaw))
        ? ISO_TS_REGEX.test(updatedSinceRaw)
          ? updatedSinceRaw
          : new Date(updatedSinceRaw).toISOString()
        : null;
    const skipMeta = sp.get('skip_meta') === '1';
    const cursorObj = decodePosCursor(sp.get('cursor'));
    const useKeyset = sp.get('keyset') === '1' || cursorObj !== null;
    const pageParam = sp.get('page');
    const limitParam = sp.get('limit');
    const hasExplicitPagination = pageParam !== null || limitParam !== null;
    const page = Math.max(1, parseInt(pageParam || '1', 10) || 1);
    const limit = hasExplicitPagination
      ? Math.min(500, Math.max(1, parseInt(limitParam || (useKeyset ? '500' : '200'), 10) || (useKeyset ? 500 : 200)))
      : useKeyset
        ? 500
        : 1000;
    const offset = useKeyset ? 0 : (page - 1) * limit;

    const { db_schema_name, name } = ctx.tenant;
    const activePlugins = ctx.activePlugins;
    const isFoodServiceActive = activePlugins.includes('food_service');
    const isInventoryBatchesActive = activePlugins.includes('inventory_batches');
    const isDeliveryActive = activePlugins.includes('delivery_fleet');
    const isSalesTeamActive = activePlugins.includes('sales_team');
    const isCreditCxcActive = activePlugins.includes('credit_cxc');
    const isLocalVenezuela = activePlugins.includes('local_venezuela');

    const data = await withTenantDb(db_schema_name, null, async (client) => {
      const productValues: unknown[] = [resolvedStoreId];
      const productConditions: string[] = [
        'p.is_active = true',
        'p.deleted_at IS NULL',
        'COALESCE(spo.is_available, true) = true',
        `(rs.store_id IS NULL OR NOT EXISTS (SELECT 1 FROM store_product_scopes sps WHERE sps.product_id = p.id) OR EXISTS (SELECT 1 FROM store_product_scopes sps WHERE sps.product_id = p.id AND sps.store_id = rs.store_id))`,
      ];

      if (q) {
        productValues.push(`%${q}%`);
        const pIdx = productValues.length;
        productConditions.push(
          `(p.name ILIKE $${pIdx} OR p.sku ILIKE $${pIdx} OR p.barcode ILIKE $${pIdx})`
        );
      }
      if (categoryId === 'none') {
        productConditions.push('p.category_id IS NULL');
      } else if (categoryId && categoryId.toLowerCase() !== 'all' && UUID_REGEX.test(categoryId)) {
        productValues.push(categoryId);
        productConditions.push(`p.category_id = $${productValues.length}::uuid`);
      }
      let updatedSinceIdx: number | null = null;
      if (updatedSince) {
        productValues.push(updatedSince);
        updatedSinceIdx = productValues.length;
        productConditions.push(`p.id IN (SELECT id FROM changed_product_ids)`);
      }

      if (useKeyset && cursorObj) {
        productValues.push(cursorObj.name, cursorObj.id);
        const curNameIdx = productValues.length - 1;
        const curIdIdx = productValues.length;
        productConditions.push(`(p.name, p.id) > ($${curNameIdx}, $${curIdIdx}::uuid)`);
      }

      const limitIdx = productValues.length + 1;
      const queryLimit = useKeyset ? limit + 1 : limit;
      const queryValues = useKeyset
        ? [...productValues, queryLimit]
        : [...productValues, queryLimit, offset];
      const limitClauseSql = useKeyset
        ? `LIMIT $${limitIdx}`
        : `LIMIT $${limitIdx} OFFSET $${productValues.length + 2}`;

      const changedIdsCteSql =
        updatedSinceIdx !== null
          ? `changed_product_ids AS (
          SELECT p_u.id
          FROM products p_u
          WHERE p_u.updated_at >= $${updatedSinceIdx}::timestamptz
          UNION
          SELECT spo_u.product_id AS id
          FROM store_product_overrides spo_u
          CROSS JOIN resolved_store rs_u
          WHERE (rs_u.store_id IS NULL OR spo_u.store_id = rs_u.store_id)
            AND spo_u.updated_at >= $${updatedSinceIdx}::timestamptz
          UNION
          SELECT i_u.product_id AS id
          FROM inventory i_u
          CROSS JOIN resolved_store rs_u
          WHERE (rs_u.store_id IS NULL OR i_u.store_id = rs_u.store_id)
            AND i_u.updated_at >= $${updatedSinceIdx}::timestamptz
          UNION
          SELECT sps_u.product_id AS id
          FROM store_product_scopes sps_u
          WHERE sps_u.created_at >= $${updatedSinceIdx}::timestamptz
        ),`
          : '';

      const productsSql = `
        WITH resolved_store AS (
          SELECT COALESCE(
            $1::uuid,
            (SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1)
          ) AS store_id
        ),
        ${changedIdsCteSql}
        paged_products AS (
          SELECT
            p.id,
            p.name,
            p.sku,
            p.barcode,
            p.description,
            p.price_primary,
            p.current_stock,
            p.min_stock_alert,
            p.category_id,
            p.image_url,
            p.is_tax_exempt,
            spo.price_override,
            spo.promo_price_primary,
            spo.promo_starts_at,
            spo.promo_ends_at,
            ${useKeyset ? '-1::int AS _total_count' : 'COUNT(*) OVER()::int AS _total_count'}
          FROM products p
          CROSS JOIN resolved_store rs
          LEFT JOIN store_product_overrides spo ON spo.product_id = p.id AND spo.store_id = rs.store_id
          WHERE ${productConditions.join(' AND ')}
          ORDER BY p.name ASC, p.id ASC
          ${limitClauseSql}
        ),
        removed_ids_agg AS (
          ${
            updatedSinceIdx !== null && ((useKeyset && !cursorObj) || (!useKeyset && page === 1))
              ? `SELECT COALESCE(jsonb_agg(p_del.id), '[]'::jsonb) AS ids
                 FROM products p_del
                 CROSS JOIN resolved_store rs_del
                 LEFT JOIN store_product_overrides spo_del
                   ON spo_del.product_id = p_del.id AND spo_del.store_id = rs_del.store_id
                 WHERE p_del.id IN (SELECT id FROM changed_product_ids)
                   AND (
                     p_del.is_active = false
                     OR p_del.deleted_at IS NOT NULL
                     OR COALESCE(spo_del.is_available, true) = false
                     OR (
                       rs_del.store_id IS NOT NULL
                       AND EXISTS (SELECT 1 FROM store_product_scopes sps WHERE sps.product_id = p_del.id)
                       AND NOT EXISTS (SELECT 1 FROM store_product_scopes sps WHERE sps.product_id = p_del.id AND sps.store_id = rs_del.store_id)
                     )
                   )`
              : `SELECT '[]'::jsonb AS ids`
          }
        ),
        inv_agg AS (
          SELECT i.product_id, COALESCE(SUM(i.quantity), 0) AS qty
          FROM inventory i
          CROSS JOIN resolved_store rs
          WHERE i.product_id IN (SELECT id FROM paged_products)
            AND (rs.store_id IS NULL OR i.store_id = rs.store_id)
          GROUP BY i.product_id
        ),
        inv_any AS (
          SELECT DISTINCT product_id
          FROM inventory
          WHERE product_id IN (SELECT id FROM paged_products)
        ),
        var_agg AS (
          SELECT pv.product_id,
                 jsonb_agg(jsonb_build_object(
                   'id', pv.id,
                   'name', pv.name,
                   'sku', pv.sku,
                   'attributes', pv.attributes,
                   'price_adjustment_primary', pv.price_adjustment_primary
                 ) ORDER BY pv.created_at ASC) AS variants
          FROM product_variants pv
          WHERE pv.is_active = true
            AND pv.product_id IN (SELECT id FROM paged_products)
          GROUP BY pv.product_id
        )${
          isFoodServiceActive
            ? `,
        mod_opt_agg AS (
          SELECT gm.group_id,
                 jsonb_agg(jsonb_build_object(
                   'product_id', opt.id,
                   'name', opt.name,
                   'price_primary', opt.price_primary
                 )) AS options
          FROM fs_group_modifiers gm
          JOIN products opt ON opt.id = gm.product_id
          WHERE opt.is_active = true
            AND opt.deleted_at IS NULL
            AND gm.group_id IN (
              SELECT DISTINCT pg_u.group_id
              FROM fs_product_groups pg_u
              WHERE pg_u.product_id IN (SELECT id FROM paged_products)
            )
          GROUP BY gm.group_id
        ),
        mod_agg AS (
          SELECT pg.product_id,
                 jsonb_agg(jsonb_build_object(
                   'group_id', mg.id,
                   'group_name', mg.name,
                   'min_select', mg.min_select,
                   'max_select', mg.max_select,
                   'required', mg.required,
                   'options', COALESCE(mo.options, '[]'::jsonb)
                 )) AS modifier_groups
          FROM fs_product_groups pg
          JOIN fs_modifier_groups mg ON mg.id = pg.group_id
          LEFT JOIN mod_opt_agg mo ON mo.group_id = mg.id
          WHERE mg.is_active = true
            AND pg.product_id IN (SELECT id FROM paged_products)
          GROUP BY pg.product_id
        )`
            : ''
        }
        SELECT prod_row.*,
               (SELECT ids FROM removed_ids_agg) AS _removed_ids,
               to_char(transaction_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS _server_synced_at
        FROM (
          SELECT
            p.id,
            p.name,
            p.sku,
            p.barcode,
            p.description,
            fn_effective_product_price(
              p.price_primary, p.price_override, p.promo_price_primary, p.promo_starts_at, p.promo_ends_at
            ) AS price_primary,
            fn_effective_product_price(
              p.price_primary, p.price_override, p.promo_price_primary, p.promo_starts_at, p.promo_ends_at
            ) AS price_usd,
            CASE
              WHEN p.promo_price_primary IS NOT NULL
               AND (p.promo_starts_at IS NULL OR now() >= p.promo_starts_at)
               AND (p.promo_ends_at IS NULL OR now() <= p.promo_ends_at)
              THEN p.promo_ends_at
              ELSE NULL
            END AS promo_ends_at,
            COALESCE(
              inv_agg.qty,
              CASE WHEN inv_any.product_id IS NOT NULL THEN 0.000 ELSE p.current_stock END
            ) AS current_stock,
            p.min_stock_alert,
            p.category_id,
            c.name AS category_name,
            p.image_url,
            p.is_tax_exempt,
            COALESCE(va.variants, '[]'::jsonb) AS variants,
            ${isFoodServiceActive ? `COALESCE(ma.modifier_groups, '[]'::jsonb)` : `'[]'::jsonb`} AS modifier_groups,
            ${
              isInventoryBatchesActive
                ? `CASE WHEN ibs.product_id IS NULL THEN NULL ELSE jsonb_build_object(
                    'is_batch_tracked', ibs.is_batch_tracked,
                    'dispatch_strategy', ibs.dispatch_strategy,
                    'require_batch_selection', ibs.require_batch_selection,
                    'block_expired_sales', ibs.block_expired_sales
                  ) END`
                : 'NULL::jsonb'
            } AS batch_settings,
            p._total_count
          FROM paged_products p
          LEFT JOIN categories c ON c.id = p.category_id
          LEFT JOIN inv_agg ON inv_agg.product_id = p.id
          LEFT JOIN inv_any ON inv_any.product_id = p.id
          LEFT JOIN var_agg va ON va.product_id = p.id
          ${isFoodServiceActive ? 'LEFT JOIN mod_agg ma ON ma.product_id = p.id' : ''}
          ${isInventoryBatchesActive ? 'LEFT JOIN ib_product_settings ibs ON ibs.product_id = p.id' : ''}
        ) prod_row
        RIGHT JOIN (SELECT 1 AS _anchor) _a ON true
        ORDER BY prod_row.name ASC, prod_row.id ASC
      `;

      const pRes = await client.query(productsSql, queryValues);
      const removedIds: string[] = Array.isArray(pRes.rows[0]?._removed_ids)
        ? (pRes.rows[0]._removed_ids as string[])
        : [];
      const serverSyncedAt =
        typeof pRes.rows[0]?._server_synced_at === 'string'
          ? (pRes.rows[0]._server_synced_at as string)
          : new Date().toISOString();
      const nonSentinelRows = pRes.rows.filter((r: Record<string, unknown>) => Boolean(r.id));
      const hasMore = useKeyset ? nonSentinelRows.length > limit : false;
      const slicedRows = useKeyset && hasMore ? nonSentinelRows.slice(0, limit) : nonSentinelRows;
      const lastSlicedRow = slicedRows[slicedRows.length - 1] as
        | { id?: unknown; name?: unknown }
        | undefined;
      const nextCursor =
        useKeyset && hasMore && lastSlicedRow?.id
          ? Buffer.from(
              JSON.stringify({ n: String(lastSlicedRow.name || ''), id: String(lastSlicedRow.id) }),
              'utf8'
            ).toString('base64url')
          : null;

      let totalProducts = useKeyset
        ? hasMore
          ? slicedRows.length + 1
          : slicedRows.length
        : Number(slicedRows[0]?._total_count ?? 0);
      if (!useKeyset && page > 1 && slicedRows.length === 0) {
        const countRes = await client.query<{ total: number }>(
          `WITH resolved_store AS (
             SELECT COALESCE(
               $1::uuid,
               (SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1)
             ) AS store_id
           )${changedIdsCteSql ? `, ${changedIdsCteSql.slice(0, -1)}` : ''}
           SELECT COUNT(*)::int AS total
           FROM products p
           CROSS JOIN resolved_store rs
           LEFT JOIN store_product_overrides spo ON spo.product_id = p.id AND spo.store_id = rs.store_id
           WHERE ${productConditions.join(' AND ')}`,
          productValues
        );
        totalProducts = Number(countRes.rows[0]?.total ?? 0);
      }

      const products = slicedRows.map((row: Record<string, unknown>) => {
        const rest = { ...row };
        delete rest._total_count;
        delete rest._removed_ids;
        delete rest._server_synced_at;
        return rest;
      });

      if (skipMeta) {
        return {
          products,
          removedIds,
          serverSyncedAt,
          totalProducts,
          hasMore,
          nextCursor,
          settings: null,
          store_id: resolvedStoreId,
          payment_methods: undefined,
          categories: undefined,
          delivery_zones: undefined,
          food_service_tables: undefined,
          daily_86_ids: undefined,
          sales_reps: undefined,
        };
      }

      const metaRes = await client.query<{
        store_id: string | null;
        settings: {
          business_name?: string;
          logo_url?: string | null;
          primary_color?: string | null;
          secondary_color?: string | null;
          accent_color?: string | null;
          primary_currency?: string;
          exchange_rate?: string | number | null;
          secondary_currency?: string;
          value?: {
            taxes?: Record<string, unknown>;
            discounts?: Record<string, unknown>;
            billing_policy?: Record<string, unknown>;
            features?: { tables_enabled?: boolean; recipes_enabled?: boolean };
            payment_configs?: Record<string, Partial<PaymentMethodConfig>>;
          };
        } | null;
        payment_methods_raw: RawPaymentMethodRow[];
        categories: Array<{ id: string; name: string }>;
        delivery_zones: Array<{
          id: string;
          name: string;
          description: string | null;
          rate_primary: number;
          estimated_time: string;
          store_id?: string | null;
        }>;
        sales_reps: Array<{ id: string; full_name: string }>;
        food_service_tables: Array<{ id: string; label: string; status: string; seats: number }>;
        daily_86_ids: string[];
      }>(
        `WITH resolved_store AS (
           SELECT COALESCE(
             $1::uuid,
             (SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1)
           ) AS store_id
         )
         SELECT
           (SELECT store_id FROM resolved_store) AS store_id,
           (
             SELECT jsonb_build_object(
               'business_name', s.business_name,
               'logo_url', s.logo_url,
               'primary_color', s.primary_color,
               'secondary_color', s.secondary_color,
               'accent_color', s.accent_color,
               'primary_currency', s.primary_currency,
               'exchange_rate', s.exchange_rate,
               'secondary_currency', s.secondary_currency,
               'value', s.value
             )
             FROM settings s
             WHERE s.key = 'general'
             LIMIT 1
           ) AS settings,
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'code', pm.code,
               'name', pm.name,
               'currency', pm.currency,
               'is_active', pm.is_active,
               'plugin_id', pm.plugin_id
             ) ORDER BY
               CASE pm.code
                 WHEN 'CASH_USD' THEN 1
                 WHEN 'BANK_TRANSFER' THEN 2
                 WHEN 'CARD' THEN 3
                 WHEN 'CASH_LOCAL' THEN 4
                 WHEN 'OTHER' THEN 5
                 ELSE 10
               END,
               pm.name ASC
             )
             FROM payment_methods pm
           ), '[]'::jsonb) AS payment_methods_raw,
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name ASC)
             FROM categories c
             WHERE c.is_active = true AND c.deleted_at IS NULL
           ), '[]'::jsonb) AS categories,
           ${
             isDeliveryActive
               ? `COALESCE((
                   SELECT jsonb_agg(jsonb_build_object(
                     'id', dz.id,
                     'name', dz.name,
                     'description', dz.description,
                     'rate_primary', dz.rate_primary,
                     'estimated_time', dz.estimated_time,
                     'store_id', dz.store_id
                   ) ORDER BY dz.sort_order ASC, dz.name ASC)
                   FROM df_zones dz, resolved_store rs
                   WHERE dz.is_active = true
                     AND (rs.store_id IS NULL OR dz.store_id IS NULL OR dz.store_id = rs.store_id)
                 ), '[]'::jsonb)`
               : `'[]'::jsonb`
           } AS delivery_zones,
           ${
             isSalesTeamActive
               ? `COALESCE((
                   SELECT jsonb_agg(jsonb_build_object('id', sp.id, 'full_name', sp.full_name) ORDER BY sp.full_name ASC)
                   FROM staff_profiles sp
                   WHERE sp.role = 'SALES_REP' AND sp.is_active = true
                 ), '[]'::jsonb)`
               : `'[]'::jsonb`
           } AS sales_reps,
           ${
             isFoodServiceActive
               ? `COALESCE((
                   SELECT jsonb_agg(jsonb_build_object(
                     'id', t.id,
                     'label', t.label,
                     'status', t.status,
                     'seats', t.seats
                   ) ORDER BY t.label ASC)
                   FROM fs_tables t
                   LEFT JOIN fs_zones z ON z.id = t.zone_id
                   CROSS JOIN resolved_store rs
                   WHERE t.is_active = true
                     AND (rs.store_id IS NULL OR COALESCE(t.store_id, z.store_id) = rs.store_id)
                 ), '[]'::jsonb)`
               : `'[]'::jsonb`
           } AS food_service_tables,
           ${
             isFoodServiceActive
               ? `COALESCE((
                   SELECT jsonb_agg(d.product_id)
                   FROM fs_daily_86 d, resolved_store rs
                   WHERE d.is_86 = true
                     AND d.service_date = platform.fn_store_local_date(COALESCE(
                       (SELECT s.timezone FROM stores s WHERE s.id = rs.store_id LIMIT 1),
                       (SELECT value->>'timezone' FROM settings WHERE key = 'general' LIMIT 1),
                       'America/Caracas'
                     ))
                     AND (rs.store_id IS NULL OR d.store_id = rs.store_id)
                 ), '[]'::jsonb)`
               : `'[]'::jsonb`
           } AS daily_86_ids`,
        [resolvedStoreId]
      );

      const meta = metaRes.rows[0];
      const paymentMethods = buildTenantPaymentMethods(
        meta?.payment_methods_raw || [],
        meta?.settings?.value?.payment_configs || {},
        {
          activePlugins,
          onlyActive: true,
          channel: 'pos',
        }
      );

      return {
        products,
        removedIds,
        serverSyncedAt,
        totalProducts,
        hasMore,
        nextCursor,
        settings: meta?.settings ?? null,
        store_id: meta?.store_id ?? resolvedStoreId,
        payment_methods: paymentMethods,
        categories: meta?.categories || [],
        delivery_zones: meta?.delivery_zones || [],
        food_service_tables: meta?.food_service_tables || [],
        daily_86_ids: meta?.daily_86_ids || [],
        sales_reps: meta?.sales_reps || [],
      };
    });

    const pagination = useKeyset
      ? {
          page: 1,
          limit,
          total: data.totalProducts,
          totalPages: data.hasMore ? 2 : 1,
          hasMore: data.hasMore,
          nextCursor: data.nextCursor,
        }
      : {
          page,
          limit,
          total: data.totalProducts,
          totalPages: Math.max(1, Math.ceil(data.totalProducts / limit)),
        };

    if (skipMeta) {
      return NextResponse.json({
        products: data.products,
        ...(updatedSince ? { removed_ids: data.removedIds } : {}),
        ...(useKeyset ? { has_more: data.hasMore, next_cursor: data.nextCursor } : {}),
        store_id: data.store_id,
        pagination,
        synced_at: data.serverSyncedAt,
      });
    }

    return NextResponse.json({
      products: data.products,
      ...(updatedSince ? { removed_ids: data.removedIds } : {}),
      ...(useKeyset ? { has_more: data.hasMore, next_cursor: data.nextCursor } : {}),
      categories: data.categories,
      payment_methods: data.payment_methods,
      delivery_zones: data.delivery_zones,
      is_delivery_active: isDeliveryActive,
      is_food_service_active: isFoodServiceActive,
      food_service_tables: data.food_service_tables,
      daily_86_ids: data.daily_86_ids,
      sales_reps: data.sales_reps,
      is_sales_team_active: isSalesTeamActive,
      is_credit_cxc_active: isCreditCxcActive,
      is_inventory_batches_active: isInventoryBatchesActive,
      is_local_venezuela: isLocalVenezuela,
      store_id: data.store_id,
      business_name: data.settings?.business_name || name || 'Comercio',
      logo_url: data.settings?.logo_url || null,
      primary_color: data.settings?.primary_color || null,
      secondary_color: data.settings?.secondary_color || null,
      accent_color: data.settings?.accent_color || null,
      currency: data.settings?.primary_currency || 'USD',
      exchange_rate: data.settings?.exchange_rate ? Number(data.settings.exchange_rate) : null,
      secondary_currency:
        data.settings?.secondary_currency || (isLocalVenezuela ? 'VES' : null),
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
      pagination,
      synced_at: data.serverSyncedAt,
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
