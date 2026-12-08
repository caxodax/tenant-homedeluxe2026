import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertTenantPlanQuota,
  getStaffAllowedStoreIds,
  isGlobalStoreAccess,
  requireTenantStaffApi,
  resolveOperationalStoreId,
  TenantAuthError,
} from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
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
    const deletedOnly = searchParams.get('deleted_only') === 'true';
    const includeDeleted = searchParams.get('include_deleted') === 'true';
    const activeStoreId = await resolveOperationalStoreId(ctx, searchParams.get('store_id'));

    // Modo ligero (< 8 KB, < 15 ms) para cambios de sucursal sin recargar catálogo ni recetas
    if (mode === 'branch_delta') {
      const deltas = await withTenantDb(schema, null, async (client) => {
        if (!activeStoreId) return {};
        const deltaRes = await client.query(
          `WITH inv_base AS (
             SELECT product_id, quantity, min_quantity, in_transit_quantity, quarantine_quantity, max_quantity, location_bin
             FROM inventory
             WHERE store_id = $1 AND variant_id IS NULL
           ),
           inv_vars AS (
             SELECT iv.product_id, jsonb_object_agg(iv.variant_id::text, iv.quantity) AS variant_stock
             FROM inventory iv
             JOIN product_variants pv ON pv.id = iv.variant_id AND pv.is_active = true
             WHERE iv.store_id = $1 AND iv.variant_id IS NOT NULL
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
           WHERE p.deleted_at IS NULL
             AND (ib.product_id IS NOT NULL OR iv.product_id IS NOT NULL OR spo.product_id IS NOT NULL)`,
          [activeStoreId]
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

    const { products, settings, plan, foodService, stores, isInventoryBatchesActive } = await withTenantDb(schema, null, async (client) => {
      let whereClause = 'p.deleted_at IS NULL';
      if (deletedOnly) {
        whereClause = 'p.deleted_at IS NOT NULL';
      } else if (includeDeleted) {
        whereClause = '1=1';
      }

      const storesRes = await client.query(
        `SELECT id, name, code, store_type, is_default FROM stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC`
      );
      const activeStores = storesRes.rows;
      const isMultiStore = activeStores.length > 1;

      // 1. Detectar si el comercio tiene el plugin de restaurante activo y lotes activo
      const isFoodServiceActive = ctx.activePlugins.includes('food_service');
      const isInventoryBatchesActive = ctx.activePlugins.includes('inventory_batches');
      let foodServiceConfig: Record<string, any> = {
        stock_control_mode: 'SIMPLE',
        auto_consume_stock: true,
      };
      if (isFoodServiceActive) {
        const pluginRes = await client.query(
          `SELECT config FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'food_service' AND is_active = true LIMIT 1`,
          [tenant.id]
        );
        if (pluginRes.rows[0]?.config) {
          foodServiceConfig = pluginRes.rows[0].config;
        }
      }

      const variantStockSql = activeStoreId
        ? (isMultiStore ? 'COALESCE(iv.quantity, 0)' : 'COALESCE(iv.quantity, pv.current_stock)')
        : 'pv.current_stock';

      const res = await client.query(
        `WITH var_agg AS (
           SELECT pv.product_id,
                  jsonb_agg(jsonb_build_object(
                    'id', pv.id,
                    'name', pv.name,
                    'sku', pv.sku,
                    'attributes', pv.attributes,
                    'price_adjustment_primary', pv.price_adjustment_primary,
                    'current_stock', ${variantStockSql}
                  ) ORDER BY pv.created_at ASC) AS variants
           FROM product_variants pv
           LEFT JOIN inventory iv ON iv.product_id = pv.product_id AND iv.variant_id = pv.id AND iv.store_id = $1
           WHERE pv.is_active = true
           GROUP BY pv.product_id
         )${isFoodServiceActive ? `,
         mod_agg AS (
           SELECT product_id, jsonb_agg(group_id) AS modifier_group_ids
           FROM fs_product_groups
           GROUP BY product_id
         ),
         rec_agg AS (
           SELECT DISTINCT product_id, true AS has_recipe
           FROM fs_recipes
           WHERE is_active = true
         )` : ''}
         SELECT p.id, p.name, p.slug, p.description, p.sku, p.barcode, 
                p.price_primary, p.price_primary as price_usd,
                p.cost_price,
                ${activeStoreId
                  ? (isMultiStore ? 'COALESCE(i.quantity, 0)' : 'COALESCE(i.quantity, p.current_stock)')
                  : 'p.current_stock'}::numeric as current_stock,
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
                ` : `'[]'::jsonb as modifier_group_ids, false as has_recipe`}${isInventoryBatchesActive ? ', COALESCE(ibs.is_batch_tracked, false) as is_batch_tracked' : ', false as is_batch_tracked'}
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN inventory i ON i.product_id = p.id AND i.variant_id IS NULL AND i.store_id = $1
         LEFT JOIN store_product_overrides spo ON spo.product_id = p.id AND spo.store_id = $1
         LEFT JOIN var_agg va ON va.product_id = p.id
         ${isFoodServiceActive ? 'LEFT JOIN mod_agg ma ON ma.product_id = p.id LEFT JOIN rec_agg ra ON ra.product_id = p.id' : ''}
         ${isInventoryBatchesActive ? 'LEFT JOIN ib_product_settings ibs ON ibs.product_id = p.id' : ''}
         WHERE ${whereClause}
         ORDER BY p.name ASC`,
        [activeStoreId]
      );

      let modifierGroups: any[] = [];
      let rawMaterials: any[] = [];
      let recipes: any[] = [];

      if (isFoodServiceActive) {
        const [mgRes, rmRes, recRes] = await Promise.all([
          client.query(`SELECT id, name, min_select, max_select FROM fs_modifier_groups WHERE is_active = true ORDER BY name ASC`),
          client.query(`SELECT id, name, unit, cost_per_unit_primary, current_stock FROM fs_raw_materials WHERE is_active = true ORDER BY name ASC`),
          client.query(`
            SELECT r.id, r.product_id, r.variant_id, r.name, r.yield_portions,
                   COALESCE(jsonb_agg(jsonb_build_object(
                     'raw_material_id', ri.raw_material_id,
                     'quantity', ri.quantity,
                     'waste_pct', ri.waste_pct,
                     'raw_material_name', rm.name,
                     'unit', rm.unit,
                     'cost_per_unit_primary', rm.cost_per_unit_primary
                   )), '[]'::jsonb) as items
            FROM fs_recipes r
            JOIN fs_recipe_items ri ON ri.recipe_id = r.id
            JOIN fs_raw_materials rm ON rm.id = ri.raw_material_id
            WHERE r.is_active = true
            GROUP BY r.id, r.product_id, r.variant_id, r.name, r.yield_portions
          `),
        ]);
        modifierGroups = mgRes.rows;
        rawMaterials = rmRes.rows;
        recipes = recRes.rows;
      }

      const settingsRes = await client.query(
        `SELECT primary_currency, secondary_currency, exchange_rate, business_name FROM settings WHERE key = 'general' LIMIT 1`
      );

      // Obtener plan del tenant para mostrar límites de catálogo
      const tenantRes = await client.query(
        `SELECT t.plan_id, sp.name as plan_name, sp.max_products 
         FROM platform.tenants t
         LEFT JOIN platform.subscription_plans sp ON sp.id = t.plan_id
         WHERE t.slug = $1 LIMIT 1`,
        [slug]
      );

      return {
        products: res.rows,
        stores: activeStores,
        settings: settingsRes.rows[0] || { primary_currency: 'USD', secondary_currency: 'VES', exchange_rate: 1 },
        plan: tenantRes.rows[0] || { plan_name: 'PRO COMERCIAL', max_products: 300 },
        foodService: {
          isActive: isFoodServiceActive,
          config: foodServiceConfig,
          modifierGroups,
          rawMaterials,
          recipes,
        },
        isInventoryBatchesActive,
      };
    });

    const allowedIds = getStaffAllowedStoreIds(ctx);
    const isGlobal = isGlobalStoreAccess(ctx, allowedIds);
    const visibleStores = !isGlobal && allowedIds.length > 0
      ? stores.filter((s: { id: string }) => allowedIds.includes(s.id))
      : stores;
    const canSwitchStore = visibleStores.length > 1;
    return NextResponse.json({ products, settings, plan, foodService, isInventoryBatchesActive, stores: visibleStores, activeStoreId, canSwitchStore });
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

    const newProduct = await withTenantDb(schema, null, async (client) => {
      await assertTenantPlanQuota(client, tenant.id, 'products', 1);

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

      // 1. Guardar Variantes de Plato (Tamaño / Proteína)
      if (hasVariants && data.variants) {
        for (let i = 0; i < data.variants.length; i++) {
          const v = data.variants[i];
          const priceAdj = Math.max(0, Number((v.price - basePrice).toFixed(2)));
          const vSku = v.sku || `${inserted.sku || 'VAR'}-${i + 1}`;
          const vAttributes = {
            size: v.size || '',
            size_label: v.size || '',
            protein: v.protein || '',
            protein_label: v.protein || '',
            is_default: Boolean(v.is_default || i === 0),
            stock_control_mode: data.stock_control_mode || 'SIMPLE',
          };

          const vRes = await client.query(
            `INSERT INTO product_variants (
              id, product_id, sku, name, attributes, price_adjustment_primary, current_stock, is_active
            ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, true) RETURNING id`,
            [inserted.id, vSku, v.name, JSON.stringify(vAttributes), priceAdj, v.stock ?? 100]
          );
          const variantId = vRes.rows[0].id;

          if (targetStoreId) {
            await client.query(
              `INSERT INTO inventory (store_id, product_id, variant_id, quantity, min_quantity)
               VALUES ($1, $2, $3, $4, 5.000)
               ON CONFLICT ON CONSTRAINT uq_inventory_store_product_variant
               DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now()`,
              [targetStoreId, inserted.id, variantId, v.stock ?? 100]
            );
          }

          // Si tiene receta específica para esta variante
          if (v.recipe_items && v.recipe_items.length > 0) {
            const recRes = await client.query(
              `INSERT INTO fs_recipes (id, product_id, variant_id, name, yield_portions)
               VALUES (gen_random_uuid(), $1, $2, $3, 1.0) RETURNING id`,
              [inserted.id, variantId, `Receta ${v.name}`]
            );
            const recipeId = recRes.rows[0].id;
            for (const item of v.recipe_items) {
              await client.query(
                `INSERT INTO fs_recipe_items (recipe_id, raw_material_id, quantity, waste_pct)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (recipe_id, raw_material_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
                [recipeId, item.raw_material_id, item.quantity, item.waste_pct || 0]
              );
            }
          }
        }
      }

      // 2. Vincular Grupos de Modificadores (Salsas / Bebidas)
      if (data.modifier_group_ids && data.modifier_group_ids.length > 0) {
        for (const groupId of data.modifier_group_ids) {
          await client.query(
            `INSERT INTO fs_product_groups (product_id, group_id)
             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [inserted.id, groupId]
          );
        }
      }

      // 3. Receta base del producto (si aplica)
      if (!hasVariants && data.recipe_items && data.recipe_items.length > 0) {
        const baseRecRes = await client.query(
          `INSERT INTO fs_recipes (id, product_id, variant_id, name, yield_portions)
           VALUES (gen_random_uuid(), $1, NULL, $2, 1.0) RETURNING id`,
          [inserted.id, `Receta ${data.name}`]
        );
        const baseRecId = baseRecRes.rows[0].id;
        for (const item of data.recipe_items) {
          await client.query(
            `INSERT INTO fs_recipe_items (recipe_id, raw_material_id, quantity, waste_pct)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (recipe_id, raw_material_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
            [baseRecId, item.raw_material_id, item.quantity, item.waste_pct || 0]
          );
        }
      }

      // Sincronizar inventario inicial en la sucursal objetivo para productos sin variantes
      if (!hasVariants && targetStoreId) {
        await client.query(
          `INSERT INTO inventory (store_id, product_id, variant_id, quantity, min_quantity)
           VALUES ($1, $2, NULL, $3, $4)
           ON CONFLICT ON CONSTRAINT uq_inventory_store_product_variant
           DO UPDATE SET quantity = EXCLUDED.quantity, min_quantity = EXCLUDED.min_quantity, updated_at = now()`,
          [targetStoreId, inserted.id, initialStock, data.min_stock_alert ?? 5]
        );
      }

      return inserted;
    });

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json({ success: true, product: newProduct });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.statusCode }
      );
    }
    console.error('Error creating product:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error interno' },
      { status: 500 }
    );
  }
}
