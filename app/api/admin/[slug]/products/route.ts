import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  assertTenantPlanQuota,
  assertValidUuid,
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  readPersistedAdminStoreId,
  requireTenantStaffApi,
  resolveOperationalStoreId,
  TenantAuthError,
  UUID_REGEX,
} from '@/lib/auth/tenant-guard';
import { isValidTenantPublicMediaUrl } from '@/lib/r2';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { invalidateTenantCache } from '@/lib/tenant';
import { insertProductGroupsBatch, insertRecipeItemsBatch } from '@/lib/plugins/food-service';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const productVariantInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1, 'Nombre de variante requerido'),
  sku: z.string().optional().nullable(),
  size: z.string().optional().nullable(),
  protein: z.string().optional().nullable(),
  price: z.number().positive('El precio de la variante debe ser mayor a 0'),
  stock: z.number().nonnegative().optional().default(0),
  is_default: z.boolean().optional().default(false),
  recipe_items: z.array(z.object({
    raw_material_id: z.string(),
    quantity: z.number().positive(),
    waste_pct: z.number().min(0).max(100).optional().default(0),
  })).optional(),
});

const productSchema = z.object({
  name: z.string().min(2, 'Nombre requerido').max(200),
  slug: z.string().min(2).max(200).regex(/^[a-z0-9-]+$/).optional(),
  description: z.string().optional().nullable(),
  sku: z.string().optional().nullable(),
  barcode: z.string().optional().nullable(),
  category_id: z.string().optional().nullable(),
  price_primary: z.number().nonnegative('El precio no puede ser negativo').optional(),
  price_usd: z.number().nonnegative('El precio no puede ser negativo').optional(),
  cost_price: z.number().nonnegative('El costo no puede ser negativo').optional().nullable(),
  is_tax_exempt: z.boolean().default(false),
  track_inventory: z.boolean().default(true),
  current_stock: z.number().nonnegative('El stock no puede ser negativo').default(0),
  min_stock_alert: z.number().nonnegative('El stock mínimo no puede ser negativo').default(5),
  is_active: z.boolean().default(true),
  image_url: z.string().optional().nullable(),
  store_id: z.string().uuid().optional().nullable(),
  // Campos gastronómicos (Plugin Food Service)
  is_dish: z.boolean().optional().default(false),
  stock_control_mode: z.enum(['UNLIMITED', 'SIMPLE', 'RAW_MATERIAL']).optional().default('SIMPLE'),
  variants: z.array(productVariantInputSchema).optional(),
  modifier_group_ids: z.array(z.string()).optional(),
  recipe_items: z.array(z.object({
    raw_material_id: z.string(),
    quantity: z.number().positive(),
    waste_pct: z.number().min(0).max(100).optional().default(0),
  })).optional(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;
    const { searchParams } = new URL(request.url);
    const mode = searchParams.get('mode');
    const skipMeta = searchParams.get('skip_meta') === '1';
    const deletedOnly = searchParams.get('deleted_only') === 'true';
    const includeDeleted = searchParams.get('include_deleted') === 'true';
    const q = (searchParams.get('q') || '').trim();
    const categoryId = (searchParams.get('category_id') || '').trim();
    const statusParam = (searchParams.get('status') || '').trim().toLowerCase();
    const filterParam = (searchParams.get('filter') || '').trim().toLowerCase();
    const lowStockOnly = filterParam === 'low_stock' && !deletedOnly;
    const pageParam = searchParams.get('page');
    const limitParam = searchParams.get('limit');
    const hasExplicitPagination = pageParam !== null || limitParam !== null;
    const page = Math.max(1, parseInt(pageParam || '1', 10) || 1);
    const limit = hasExplicitPagination
      ? Math.min(200, Math.max(1, parseInt(limitParam || '50', 10) || 50))
      : 500;
    const offset = (page - 1) * limit;
    const effectiveStoreParam = await readPersistedAdminStoreId(ctx, searchParams.get('store_id'));
    const activeStoreId = await resolveOperationalStoreId(ctx, effectiveStoreParam);

    // Modo ligero (< 8 KB, < 15 ms) para cambios de sucursal sin recargar catálogo ni recetas
    if (mode === 'branch_delta') {
      const hasIdsParam = searchParams.has('ids');
      const rawIds = (searchParams.get('ids') || '').trim();
      const deltaIds = rawIds
        ? rawIds
            .split(',')
            .map((s) => s.trim())
            .filter((s) => UUID_REGEX.test(s))
            .slice(0, 200)
        : [];
      const deltas = await withTenantDb(schema, null, async (client) => {
        if (!activeStoreId) return {};
        if (hasIdsParam && deltaIds.length === 0) return {};
        const deltaParams: unknown[] = deltaIds.length > 0 ? [activeStoreId, deltaIds] : [activeStoreId];
        const invBaseFilter = deltaIds.length > 0 ? ' AND product_id = ANY($2::uuid[])' : '';
        const invVarsFilter = deltaIds.length > 0 ? ' AND iv.product_id = ANY($2::uuid[])' : '';
        const outerIdFilter = deltaIds.length > 0 ? ' AND p.id = ANY($2::uuid[])' : '';
        const limitClause = deltaIds.length > 0 ? '' : ' LIMIT 500';
        const deltaRes = await client.query(
          `WITH inv_base AS (
             SELECT product_id, quantity, min_quantity, in_transit_quantity, quarantine_quantity, max_quantity, location_bin
             FROM inventory
             WHERE store_id = $1 AND variant_id IS NULL${invBaseFilter}
           ),
           inv_vars AS (
             SELECT iv.product_id, jsonb_object_agg(iv.variant_id::text, iv.quantity) AS variant_stock
             FROM inventory iv
             JOIN product_variants pv ON pv.id = iv.variant_id AND pv.is_active = true
             WHERE iv.store_id = $1 AND iv.variant_id IS NOT NULL${invVarsFilter}
             GROUP BY iv.product_id
           )
           SELECT p.id,
                  COALESCE(ib.quantity, 0)::numeric AS current_stock,
                  COALESCE(ib.in_transit_quantity, 0)::numeric AS in_transit_quantity,
                  COALESCE(ib.quarantine_quantity, 0)::numeric AS quarantine_quantity,
                  ib.min_quantity::numeric AS min_stock_alert,
                  ib.max_quantity::numeric AS max_quantity,
                  ib.location_bin,
                  spo.price_override::numeric AS price_override,
                  spo.promo_price_primary::numeric AS promo_price_primary,
                  spo.promo_starts_at,
                  spo.promo_ends_at,
                  spo.is_available AS store_is_available,
                  fn_effective_product_price(
                    p.price_primary, spo.price_override, spo.promo_price_primary, spo.promo_starts_at, spo.promo_ends_at
                  )::numeric AS effective_price_primary,
                  iv.variant_stock
           FROM products p
           LEFT JOIN inv_base ib ON ib.product_id = p.id
           LEFT JOIN inv_vars iv ON iv.product_id = p.id
           LEFT JOIN store_product_overrides spo ON spo.product_id = p.id AND spo.store_id = $1
           WHERE p.deleted_at IS NULL${outerIdFilter}
             AND (ib.product_id IS NOT NULL OR iv.product_id IS NOT NULL OR spo.product_id IS NOT NULL)${limitClause}`,
          deltaParams
        );

        const out: Record<string, Record<string, unknown>> = {};
        for (const row of deltaRes.rows) {
          const entry: Record<string, unknown> = {
            current_stock: Number(row.current_stock ?? 0),
          };
          if (Number(row.in_transit_quantity ?? 0) > 0) entry.in_transit_quantity = Number(row.in_transit_quantity);
          if (Number(row.quarantine_quantity ?? 0) > 0) entry.quarantine_quantity = Number(row.quarantine_quantity);
          if (row.min_stock_alert !== null) entry.min_stock_alert = Number(row.min_stock_alert);
          if (row.max_quantity !== null) entry.max_quantity = Number(row.max_quantity);
          if (row.location_bin) entry.location_bin = row.location_bin;
          if (row.price_override !== null) entry.price_override = Number(row.price_override);
          if (row.promo_price_primary !== null) entry.promo_price_primary = Number(row.promo_price_primary);
          if (row.promo_starts_at) entry.promo_starts_at = row.promo_starts_at;
          if (row.promo_ends_at) entry.promo_ends_at = row.promo_ends_at;
          if (row.store_is_available === false) entry.store_is_available = false;
          if (row.effective_price_primary !== null) entry.effective_price_primary = Number(row.effective_price_primary);
          if (row.variant_stock) entry.variant_stock = row.variant_stock;
          out[row.id] = entry;
        }
        return out;
      });
      return NextResponse.json({ mode: 'branch_delta', store_id: activeStoreId, deltas });
    }

    const {
      products,
      totalCount,
      settings,
      plan,
      foodService,
      catalogSummary,
      stores,
      isInventoryBatchesActive,
    } = await withTenantDb(schema, null, async (client) => {
      const conditions: string[] = [];
      if (deletedOnly) {
        conditions.push('p.deleted_at IS NOT NULL');
      } else if (!includeDeleted) {
        conditions.push('p.deleted_at IS NULL');
      }

      const queryValues: unknown[] = [activeStoreId];
      if (q) {
        queryValues.push(`%${q}%`);
        const pIdx = queryValues.length;
        conditions.push(
          `(p.name ILIKE $${pIdx} OR p.sku ILIKE $${pIdx} OR p.barcode ILIKE $${pIdx})`
        );
      }
      if (categoryId === 'none') {
        conditions.push('p.category_id IS NULL');
      } else if (categoryId && categoryId.toLowerCase() !== 'all' && UUID_REGEX.test(categoryId)) {
        queryValues.push(categoryId);
        conditions.push(`p.category_id = $${queryValues.length}::uuid`);
      }
      if (statusParam === 'active') {
        conditions.push('p.is_active = true');
      } else if (statusParam === 'inactive') {
        conditions.push('p.is_active = false');
      }

      let lowStockJoinSql = '';
      if (lowStockOnly) {
        conditions.push('p.deleted_at IS NULL');
        conditions.push('p.is_active = true');
        conditions.push('p.track_inventory = true');
        lowStockJoinSql =
          'CROSS JOIN store_meta sm_ls LEFT JOIN inventory i_ls ON i_ls.product_id = p.id AND i_ls.variant_id IS NULL AND i_ls.store_id = $1';
        conditions.push(
          `((CASE WHEN $1::uuid IS NULL THEN p.current_stock WHEN sm_ls.is_multi_store THEN COALESCE(i_ls.quantity, 0) ELSE COALESCE(i_ls.quantity, p.current_stock) END) + COALESCE(i_ls.in_transit_quantity, 0)) <= COALESCE(i_ls.min_quantity, p.min_stock_alert, 0)`
        );
      }

      const whereClause = conditions.length > 0 ? conditions.join(' AND ') : '1=1';

      const isFoodServiceActive = ctx.activePlugins.includes('food_service');
      const isInventoryBatchesActive = ctx.activePlugins.includes('inventory_batches');
      const isLocalVenezuela = ctx.activePlugins.includes('local_venezuela');

      let metaRow: {
        stores: Array<{ id: string; name: string; code: string; store_type: string; is_default: boolean }>;
        settings: Record<string, unknown> | null;
        plan: { plan_id?: string; plan_name: string; max_products: number } | null;
        food_service_config: Record<string, unknown> | null;
        catalog_summary: {
          active_count: number;
          archived_count: number;
          categories: Array<{ id: string; name: string; count: number }>;
        } | null;
      } | undefined;

      if (!skipMeta) {
        const metaRes = await client.query<{
          stores: Array<{ id: string; name: string; code: string; store_type: string; is_default: boolean }>;
          settings: Record<string, unknown> | null;
          plan: { plan_id?: string; plan_name: string; max_products: number } | null;
          food_service_config: Record<string, unknown> | null;
          catalog_summary: {
            active_count: number;
            archived_count: number;
            categories: Array<{ id: string; name: string; count: number }>;
          } | null;
        }>(
          `SELECT
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', s.id,
                 'name', s.name,
                 'code', s.code,
                 'store_type', s.store_type,
                 'is_default', s.is_default
               ) ORDER BY s.is_default DESC, s.created_at ASC)
               FROM stores s
               WHERE s.is_active = true
             ), '[]'::jsonb) AS stores,
             (
               SELECT jsonb_build_object(
                 'primary_currency', st.primary_currency,
                 'secondary_currency', st.secondary_currency,
                 'exchange_rate', st.exchange_rate,
                 'business_name', st.business_name
               )
               FROM settings st
               WHERE st.key = 'general'
               LIMIT 1
             ) AS settings,
             (
               SELECT jsonb_build_object(
                 'plan_id', t.plan_id,
                 'plan_name', sp.name,
                 'max_products', sp.max_products
               )
               FROM platform.tenants t
               LEFT JOIN platform.subscription_plans sp ON sp.id = t.plan_id
               WHERE t.slug = $1
               LIMIT 1
             ) AS plan,
             ${
               isFoodServiceActive
                 ? `(
                     SELECT tp.config
                     FROM platform.tenant_plugins tp
                     WHERE tp.tenant_id = $2 AND tp.plugin_id = 'food_service' AND tp.is_active = true
                     LIMIT 1
                   )`
                 : 'NULL::jsonb'
             } AS food_service_config,
             jsonb_build_object(
               'active_count', COALESCE((SELECT COUNT(*)::int FROM products WHERE deleted_at IS NULL), 0),
               'archived_count', COALESCE((SELECT COUNT(*)::int FROM products WHERE deleted_at IS NOT NULL), 0),
               'categories', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object(
                   'id', cat_row.id,
                   'name', cat_row.name,
                   'count', cat_row.count
                 ) ORDER BY cat_row.name ASC)
                 FROM (
                   SELECT COALESCE(p.category_id::text, 'none') AS id,
                          COALESCE(c.name, 'Sin categoría') AS name,
                          COUNT(*)::int AS count
                   FROM products p
                   LEFT JOIN categories c ON c.id = p.category_id
                   WHERE p.deleted_at IS NULL
                   GROUP BY COALESCE(p.category_id::text, 'none'), COALESCE(c.name, 'Sin categoría')
                 ) cat_row
               ), '[]'::jsonb)
             ) AS catalog_summary`,
          isFoodServiceActive ? [slug, tenant.id] : [slug]
        );
        metaRow = metaRes.rows[0];
      }

      const activeStores = metaRow?.stores || [];
      const foodServiceConfig: Record<string, unknown> = metaRow?.food_service_config || {
        stock_control_mode: 'SIMPLE',
        auto_consume_stock: true,
      };

      const sortByParam = (searchParams.get('sort_by') || '').trim().toLowerCase();
      const sortDirSql = searchParams.get('sort_dir') === 'desc' ? 'DESC' : 'ASC';
      let sortJoinSql = '';
      let innerOrderBySql = 'p.name ASC, p.id ASC';
      if (sortByParam === 'name') {
        innerOrderBySql = `p.name ${sortDirSql}, p.id ${sortDirSql}`;
      } else if (sortByParam === 'category') {
        sortJoinSql = 'LEFT JOIN categories c_sort ON c_sort.id = p.category_id';
        innerOrderBySql = `COALESCE(c_sort.name, '') ${sortDirSql}, p.name ASC, p.id ASC`;
      } else if (sortByParam === 'price') {
        innerOrderBySql = `p.price_primary ${sortDirSql}, p.name ASC, p.id ASC`;
      } else if (sortByParam === 'stock') {
        sortJoinSql = 'CROSS JOIN store_meta sm_sort LEFT JOIN inventory i_sort ON i_sort.product_id = p.id AND i_sort.variant_id IS NULL AND i_sort.store_id = $1';
        innerOrderBySql = `(CASE WHEN $1::uuid IS NULL THEN p.current_stock WHEN sm_sort.is_multi_store THEN COALESCE(i_sort.quantity, 0) ELSE COALESCE(i_sort.quantity, p.current_stock) END) ${sortDirSql}, p.name ASC, p.id ASC`;
      } else if (sortByParam === 'status') {
        innerOrderBySql = `(CASE WHEN p.deleted_at IS NOT NULL THEN 'Papelera' WHEN p.is_active THEN 'Activo' ELSE 'Pausado' END) ${sortDirSql}, p.name ASC, p.id ASC`;
      }

      const limitIdx = queryValues.length + 1;
      const offsetIdx = queryValues.length + 2;
      const paginatedValues = [...queryValues, limit, offset];

      const res = await client.query(
        `WITH store_meta AS (
           SELECT (COUNT(*) > 1) AS is_multi_store
           FROM stores
           WHERE is_active = true
         ),
         paged_products AS (
           SELECT p.id, p.name, p.slug, p.description, p.sku, p.barcode,
                  p.price_primary, p.cost_price, p.current_stock, p.min_stock_alert,
                  p.is_active, p.deleted_at, p.image_url, p.is_tax_exempt,
                  p.track_inventory, p.category_id,
                  COUNT(*) OVER()::int AS _total_count,
                  ROW_NUMBER() OVER (ORDER BY ${innerOrderBySql})::int AS _sort_pos
           FROM products p
           ${lowStockJoinSql}
           ${sortJoinSql}
           WHERE ${whereClause}
           ORDER BY ${innerOrderBySql}
           LIMIT $${limitIdx} OFFSET $${offsetIdx}
         ),
         var_agg AS (
           SELECT pv.product_id,
                  jsonb_agg(jsonb_build_object(
                    'id', pv.id,
                    'name', pv.name,
                    'sku', pv.sku,
                    'attributes', pv.attributes,
                    'price_adjustment_primary', pv.price_adjustment_primary,
                    'current_stock', CASE
                      WHEN $1::uuid IS NULL THEN pv.current_stock
                      WHEN (SELECT is_multi_store FROM store_meta) THEN COALESCE(iv.quantity, 0)
                      ELSE COALESCE(iv.quantity, pv.current_stock)
                    END
                  ) ORDER BY pv.created_at ASC) AS variants
           FROM product_variants pv
           LEFT JOIN inventory iv ON iv.product_id = pv.product_id AND iv.variant_id = pv.id AND iv.store_id = $1
           WHERE pv.is_active = true
             AND pv.product_id IN (SELECT id FROM paged_products)
           GROUP BY pv.product_id
         )${isFoodServiceActive ? `,
         mod_agg AS (
           SELECT product_id, jsonb_agg(group_id) AS modifier_group_ids
           FROM fs_product_groups
           WHERE product_id IN (SELECT id FROM paged_products)
           GROUP BY product_id
         ),
         rec_agg AS (
           SELECT DISTINCT product_id, true AS has_recipe
           FROM fs_recipes
           WHERE is_active = true
             AND product_id IN (SELECT id FROM paged_products)
         )` : ''}
         SELECT p.id, p.name, p.slug, p.description, p.sku, p.barcode,
                p.price_primary, p.price_primary as price_usd,
                p.cost_price,
                CASE
                  WHEN $1::uuid IS NULL THEN p.current_stock
                  WHEN sm.is_multi_store THEN COALESCE(i.quantity, 0)
                  ELSE COALESCE(i.quantity, p.current_stock)
                END::numeric as current_stock,
                COALESCE(i.in_transit_quantity, 0)::numeric as in_transit_quantity,
                COALESCE(i.quarantine_quantity, 0)::numeric as quarantine_quantity,
                COALESCE(i.min_quantity, p.min_stock_alert)::numeric as min_stock_alert,
                i.max_quantity::numeric as max_quantity,
                i.location_bin,
                p.is_active,
                p.deleted_at, p.image_url, p.is_tax_exempt, p.track_inventory,
                spo.price_override,
                spo.promo_price_primary,
                spo.promo_starts_at,
                spo.promo_ends_at,
                fn_effective_product_price(
                  p.price_primary, spo.price_override, spo.promo_price_primary, spo.promo_starts_at, spo.promo_ends_at
                ) as effective_price_primary,
                COALESCE(spo.is_available, true) as store_is_available,
                c.name as category_name, c.id as category_id,
                COALESCE(va.variants, '[]'::jsonb) as variants,
                ${isFoodServiceActive ? `
                COALESCE(ma.modifier_group_ids, '[]'::jsonb) as modifier_group_ids,
                COALESCE(ra.has_recipe, false) as has_recipe
                ` : `'[]'::jsonb as modifier_group_ids, false as has_recipe`}${isInventoryBatchesActive ? ', COALESCE(ibs.is_batch_tracked, false) as is_batch_tracked' : ', false as is_batch_tracked'},
                p._total_count
         FROM paged_products p
         CROSS JOIN store_meta sm
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN inventory i ON i.product_id = p.id AND i.variant_id IS NULL AND i.store_id = $1
         LEFT JOIN store_product_overrides spo ON spo.product_id = p.id AND spo.store_id = $1
         LEFT JOIN var_agg va ON va.product_id = p.id
         ${isFoodServiceActive ? 'LEFT JOIN mod_agg ma ON ma.product_id = p.id LEFT JOIN rec_agg ra ON ra.product_id = p.id' : ''}
         ${isInventoryBatchesActive ? 'LEFT JOIN ib_product_settings ibs ON ibs.product_id = p.id' : ''}
         ORDER BY p._sort_pos ASC`,
        paginatedValues
      );

      let totalCount = Number(res.rows[0]?._total_count ?? 0);
      if (page > 1 && res.rows.length === 0) {
        const countRes = await client.query<{ total: number }>(
          `WITH store_meta AS (
             SELECT (COUNT(*) > 1) AS is_multi_store
             FROM stores
             WHERE is_active = true
           )
           SELECT COUNT(*)::int AS total
           FROM products p
           ${lowStockJoinSql}
           WHERE ($1::uuid IS NULL OR true) AND ${whereClause}`,
          queryValues
        );
        totalCount = Number(countRes.rows[0]?.total ?? 0);
      }

      let modifierGroups: Array<Record<string, unknown>> = [];
      let rawMaterials: Array<Record<string, unknown>> = [];
      let recipes: Array<Record<string, unknown>> = [];

      if (isFoodServiceActive && !skipMeta) {
        const fsMetaRes = await client.query<{
          modifier_groups: Array<Record<string, unknown>>;
          raw_materials: Array<Record<string, unknown>>;
          recipes: Array<Record<string, unknown>>;
        }>(
          `SELECT
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', mg.id,
                 'name', mg.name,
                 'min_select', mg.min_select,
                 'max_select', mg.max_select
               ) ORDER BY mg.name ASC)
               FROM fs_modifier_groups mg
               WHERE mg.is_active = true
             ), '[]'::jsonb) AS modifier_groups,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', rm.id,
                 'name', rm.name,
                 'unit', rm.unit,
                 'cost_per_unit_primary', rm.cost_per_unit_primary,
                 'current_stock', rm.current_stock
               ) ORDER BY rm.name ASC)
               FROM fs_raw_materials rm
               WHERE rm.is_active = true
             ), '[]'::jsonb) AS raw_materials,
             COALESCE((
               SELECT jsonb_agg(rec)
               FROM (
                 SELECT r.id, r.product_id, r.variant_id, r.name, r.yield_portions,
                        COALESCE(jsonb_agg(jsonb_build_object(
                          'raw_material_id', ri.raw_material_id,
                          'quantity', ri.quantity,
                          'waste_pct', ri.waste_pct,
                          'raw_material_name', rm.name,
                          'unit', rm.unit,
                          'cost_per_unit_primary', rm.cost_per_unit_primary
                        )), '[]'::jsonb) AS items
                 FROM fs_recipes r
                 JOIN fs_recipe_items ri ON ri.recipe_id = r.id
                 JOIN fs_raw_materials rm ON rm.id = ri.raw_material_id
                 WHERE r.is_active = true
                 GROUP BY r.id, r.product_id, r.variant_id, r.name, r.yield_portions
               ) rec
             ), '[]'::jsonb) AS recipes`
        );
        modifierGroups = fsMetaRes.rows[0]?.modifier_groups || [];
        rawMaterials = fsMetaRes.rows[0]?.raw_materials || [];
        recipes = fsMetaRes.rows[0]?.recipes || [];
      }

      const cleanedProducts = res.rows.map((row: Record<string, unknown>) => {
        const rest = { ...row };
        delete rest._total_count;
        return rest;
      });

      return {
        products: cleanedProducts,
        totalCount,
        stores: activeStores,
        settings: metaRow?.settings || {
          primary_currency: 'USD',
          secondary_currency: isLocalVenezuela ? 'VES' : null,
          exchange_rate: 1,
        },
        plan: metaRow?.plan || { plan_name: 'PRO COMERCIAL', max_products: 300 },
        foodService: {
          isActive: isFoodServiceActive,
          config: foodServiceConfig,
          modifierGroups,
          rawMaterials,
          recipes,
        },
        catalogSummary: metaRow?.catalog_summary ?? null,
        isInventoryBatchesActive,
      };
    });

    const pagination = {
      page,
      limit,
      total: totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / limit)),
    };

    if (skipMeta) {
      return NextResponse.json({
        products,
        activeStoreId,
        pagination,
      });
    }

    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);
    const visibleStores = !isGlobal && allowedIds.length > 0
      ? stores.filter((s: { id: string }) => allowedIds.includes(s.id))
      : stores;
    const canSwitchStore = visibleStores.length > 1;
    return NextResponse.json({
      products,
      settings,
      plan,
      foodService,
      catalogSummary,
      isInventoryBatchesActive,
      stores: visibleStores,
      activeStoreId,
      canSwitchStore,
      pagination,
    });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.statusCode }
      );
    }
    console.error('Error fetching products:', error);
    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    assertGlobalStoreAccess(ctx, 'creación de productos en catálogo global');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;
    const body = await request.json();
    const parsed = productSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;
    if (data.category_id && data.category_id.trim()) {
      assertValidUuid(data.category_id.trim(), 'category_id');
    }
    if (typeof data.image_url === 'string' && data.image_url.trim().length > 0) {
      if (!isValidTenantPublicMediaUrl(data.image_url, slug, ['products', 'general'])) {
        return NextResponse.json(
          { error: 'La URL de imagen no es válida o no pertenece a este comercio' },
          { status: 400 }
        );
      }
    }
    const targetStoreId = await resolveOperationalStoreId(ctx, data.store_id || null);
    const hasVariants = Boolean(data.variants && data.variants.length > 0);
    const basePrice = hasVariants 
      ? Math.min(...(data.variants || []).map((v) => v.price))
      : Math.max(0, Number(data.price_primary ?? data.price_usd ?? 0));

    let trackInventory = data.track_inventory;
    let initialStock = data.current_stock;

    if (data.is_dish) {
      if (data.stock_control_mode === 'UNLIMITED') {
        trackInventory = false;
        initialStock = 999;
      } else if (data.stock_control_mode === 'RAW_MATERIAL') {
        trackInventory = false;
        initialStock = 500;
      } else if (data.stock_control_mode === 'SIMPLE') {
        trackInventory = true;
        initialStock = hasVariants
          ? (data.variants || []).reduce((sum, v) => sum + (v.stock || 0), 0)
          : data.current_stock;
      }
    }

    const productSlug = data.slug || data.name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    const newProduct = await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      await assertTenantPlanQuota(client, tenant.id, 'products', 1);

      const rateRes = await client.query<{ exchange_rate: string | number | null }>(
        `SELECT COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate FROM settings WHERE key = 'general' LIMIT 1`
      );
      const activeRate = Math.max(Number(rateRes.rows[0]?.exchange_rate ?? 1), 0.0001);
      const unitCostPrimary = Math.max(0, Number(data.cost_price || 0));

      const pRes = await client.query(
        `INSERT INTO products (
          id, category_id, name, slug, description, sku, barcode,
          image_url, price_primary, cost_price, current_stock, min_stock_alert,
          track_inventory, is_tax_exempt, is_active, created_at, updated_at
        ) VALUES (
          gen_random_uuid(), $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11,
          $12, $13, $14, now(), now()
        ) RETURNING id, category_id, name, slug, description, sku, barcode,
                    image_url, price_primary, price_primary as price_usd,
                    cost_price, current_stock, min_stock_alert,
                    track_inventory, is_tax_exempt, is_active, created_at, updated_at`,
        [
          data.category_id || null,
          data.name,
          `${productSlug}-${Date.now().toString().slice(-4)}`,
          data.description || null,
          data.sku || null,
          data.barcode || null,
          data.image_url || null,
          basePrice,
          data.cost_price || 0,
          initialStock,
          data.min_stock_alert,
          trackInventory,
          data.is_tax_exempt,
          data.is_active,
        ]
      );

      const inserted = pRes.rows[0];

      // 1. Guardar Variantes de Plato (Tamaño / Proteína) en lote via UNNEST
      if (hasVariants && data.variants && data.variants.length > 0) {
        const vIds: string[] = [];
        const vSkus: string[] = [];
        const vNames: string[] = [];
        const vAttrs: string[] = [];
        const vPriceAdjs: number[] = [];
        const vStocks: number[] = [];

        for (let i = 0; i < data.variants.length; i++) {
          const v = data.variants[i];
          vIds.push(randomUUID());
          vSkus.push(v.sku || `${inserted.sku || 'VAR'}-${i + 1}`);
          vNames.push(v.name);
          vAttrs.push(
            JSON.stringify({
              size: v.size || '',
              size_label: v.size || '',
              protein: v.protein || '',
              protein_label: v.protein || '',
              is_default: Boolean(v.is_default || i === 0),
              stock_control_mode: data.stock_control_mode || 'SIMPLE',
            })
          );
          vPriceAdjs.push(Math.max(0, Number((v.price - basePrice).toFixed(2))));
          vStocks.push(Number(v.stock ?? 0));
        }

        await client.query(
          `INSERT INTO product_variants (
             id, product_id, sku, name, attributes, price_adjustment_primary, current_stock, is_active
           )
           SELECT u.id, $1::uuid, u.sku, u.name, u.attrs, u.price_adj, u.stock, true
           FROM unnest($2::uuid[], $3::text[], $4::text[], $5::jsonb[], $6::numeric[], $7::numeric[])
             AS u(id, sku, name, attrs, price_adj, stock)`,
          [inserted.id, vIds, vSkus, vNames, vAttrs, vPriceAdjs, vStocks]
        );

        if (targetStoreId) {
          await client.query(
            `INSERT INTO inventory (store_id, product_id, variant_id, quantity, min_quantity)
             SELECT $1::uuid, $2::uuid, u.vid, u.qty, 5.000
             FROM unnest($3::uuid[], $4::numeric[]) AS u(vid, qty)
             ON CONFLICT ON CONSTRAINT uq_inventory_store_product_variant
             DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now()`,
            [targetStoreId, inserted.id, vIds, vStocks]
          );

          const movIds: string[] = [];
          const movQtys: number[] = [];
          const movNotes: string[] = [];
          for (let i = 0; i < data.variants.length; i++) {
            if (vStocks[i] > 0.0005) {
              movIds.push(vIds[i]);
              movQtys.push(vStocks[i]);
              movNotes.push(`Stock inicial al crear variante ${data.variants[i].name}`);
            }
          }
          if (movIds.length > 0) {
            await client.query(
              `INSERT INTO inventory_movements (
                 store_id, product_id, variant_id, quantity_change, previous_quantity,
<<<<<<< ours
                 new_quantity, movement_type, reference_id, notes, created_by
               )
               SELECT $1::uuid, $2::uuid, u.vid, u.qty, 0.000, u.qty, 'INITIAL_STOCK', $3, u.notes, $4::uuid
=======
                 new_quantity, movement_type, reference_id, notes, created_by,
                 unit_cost_primary, exchange_rate_applied
               )
               SELECT $1::uuid, $2::uuid, u.vid, u.qty, 0.000, u.qty, 'INITIAL_STOCK', $3, u.notes, $4::uuid,
                      $8::numeric(14,4), $9::numeric(12,4)
>>>>>>> theirs
               FROM unnest($5::uuid[], $6::numeric[], $7::text[]) AS u(vid, qty, notes)`,
              [
                targetStoreId,
                inserted.id,
                `PRODUCT_CREATE:${inserted.id}`,
                ctx.staffProfileId,
                movIds,
                movQtys,
                movNotes,
<<<<<<< ours
=======
                unitCostPrimary,
                activeRate,
>>>>>>> theirs
              ]
            );
          }
        }

        for (let i = 0; i < data.variants.length; i++) {
          const v = data.variants[i];
          if (v.recipe_items && v.recipe_items.length > 0) {
            const recRes = await client.query(
              `INSERT INTO fs_recipes (id, product_id, variant_id, name, yield_portions)
               VALUES (gen_random_uuid(), $1, $2, $3, 1.0) RETURNING id`,
              [inserted.id, vIds[i], `Receta ${v.name}`]
            );
            const recipeId = recRes.rows[0].id as string;
            await insertRecipeItemsBatch(client, recipeId, v.recipe_items);
          }
        }
      }

      // 2. Vincular Grupos de Modificadores (Salsas / Bebidas)
      if (data.modifier_group_ids && data.modifier_group_ids.length > 0) {
        await insertProductGroupsBatch(client, inserted.id, data.modifier_group_ids);
      }

      // 3. Receta base del producto (si aplica)
      if (!hasVariants && data.recipe_items && data.recipe_items.length > 0) {
        const baseRecRes = await client.query(
          `INSERT INTO fs_recipes (id, product_id, variant_id, name, yield_portions)
           VALUES (gen_random_uuid(), $1, NULL, $2, 1.0) RETURNING id`,
          [inserted.id, `Receta ${data.name}`]
        );
        const baseRecId = baseRecRes.rows[0].id as string;
        await insertRecipeItemsBatch(client, baseRecId, data.recipe_items);
      }

      // Sincronizar inventario inicial + Kardex INITIAL_STOCK en la sucursal objetivo para productos sin variantes
      if (!hasVariants && targetStoreId) {
        const initQty = Number(initialStock) || 0;
        await client.query(
          `INSERT INTO inventory (store_id, product_id, variant_id, quantity, min_quantity)
           VALUES ($1, $2, NULL, $3, $4)
           ON CONFLICT ON CONSTRAINT uq_inventory_store_product_variant
           DO UPDATE SET quantity = EXCLUDED.quantity, min_quantity = EXCLUDED.min_quantity, updated_at = now()`,
          [targetStoreId, inserted.id, initQty, data.min_stock_alert ?? 5]
<<<<<<< ours
        );
        if (initQty > 0.0005) {
          await client.query(
            `INSERT INTO inventory_movements (
               store_id, product_id, variant_id, quantity_change, previous_quantity,
               new_quantity, movement_type, reference_id, notes, created_by
             ) VALUES ($1, $2, NULL, $3, 0.000, $3, 'INITIAL_STOCK', $4, $5, $6)`,
            [
              targetStoreId,
              inserted.id,
              initQty,
              `PRODUCT_CREATE:${inserted.id}`,
              'Stock inicial al crear producto',
              ctx.staffProfileId,
            ]
          );
        }
      }

      if (targetStoreId) {
        const syncedRes = await client.query<{ current_stock: string }>(
          `SELECT current_stock FROM products WHERE id = $1 LIMIT 1`,
          [inserted.id]
        );
=======
        );
        if (initQty > 0.0005) {
          await client.query(
            `INSERT INTO inventory_movements (
               store_id, product_id, variant_id, quantity_change, previous_quantity,
               new_quantity, movement_type, reference_id, notes, created_by,
               unit_cost_primary, exchange_rate_applied
             ) VALUES ($1, $2, NULL, $3, 0.000, $3, 'INITIAL_STOCK', $4, $5, $6, $7, $8)`,
            [
              targetStoreId,
              inserted.id,
              initQty,
              `PRODUCT_CREATE:${inserted.id}`,
              'Stock inicial al crear producto',
              ctx.staffProfileId,
              unitCostPrimary,
              activeRate,
            ]
          );
        }
      }

      if (targetStoreId) {
        const syncedRes = await client.query<{ current_stock: string }>(
          `SELECT current_stock FROM products WHERE id = $1 LIMIT 1`,
          [inserted.id]
        );
>>>>>>> theirs
        if (syncedRes.rows[0]) {
          inserted.current_stock = syncedRes.rows[0].current_stock;
        }
      }

      return inserted;
    });

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json({ success: true, product: newProduct });
  } catch (error) {
    return safeApiErrorResponse(error, 'Error creando producto', {
      defaultStatus: 500,
      logLabel: '[products POST]',
    });
  }
}
