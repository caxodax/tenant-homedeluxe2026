import { NextRequest, NextResponse } from 'next/server';
import type { PoolClient } from 'pg';
import { queryOptionalWithSavepoint, withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  assertTenantPlanQuota,
  assertValidUuid,
  isGlobalStoreAccess,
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

/** Ajusta inventario de una sede bajo FOR UPDATE y registra el delta exacto en Kardex. */
async function adjustBranchInventoryWithKardex(
  client: PoolClient,
  params: {
    storeId: string;
    productId: string;
    variantId: string | null;
    targetQty?: number;
    minQty?: number;
    isBatchTrackedSku: boolean;
    batchErrorMsg: string;
    isNewVariant: boolean;
    movementNotes: string;
    createdBy: string | null;
  }
): Promise<void> {
  const invRes = await client.query<{ id: string; quantity: string }>(
    `SELECT id, quantity FROM inventory
     WHERE store_id = $1 AND product_id = $2 AND variant_id IS NOT DISTINCT FROM $3
     FOR UPDATE`,
    [params.storeId, params.productId, params.variantId]
  );

  const prevQty = invRes.rows[0] ? Number(invRes.rows[0].quantity) : 0;
  const targetQty = params.targetQty !== undefined ? Number(params.targetQty) : undefined;
  const delta = targetQty !== undefined ? Number((targetQty - prevQty).toFixed(3)) : 0;
  const hasStockChange = targetQty !== undefined && Math.abs(delta) > 0.0005;
  const hasMinQtyUpdate = params.minQty !== undefined;

  if (params.isBatchTrackedSku && !params.isNewVariant && hasStockChange) {
    throw new TenantAuthError(
      params.batchErrorMsg,
      409,
      'BATCH_TRACKED_STOCK_LOCKED'
    );
  }

  const shouldApplyQty = !params.isBatchTrackedSku && hasStockChange;
  if ((invRes.rowCount || 0) === 0) {
    if (!params.isBatchTrackedSku || hasMinQtyUpdate) {
      const insertQty = !params.isBatchTrackedSku && targetQty !== undefined ? targetQty : 0;
      await client.query(
        `INSERT INTO inventory (store_id, product_id, variant_id, quantity, min_quantity)
         VALUES ($1, $2, $3, $4, $5)`,
        [params.storeId, params.productId, params.variantId, insertQty, params.minQty ?? 5]
      );
    }
  } else if (shouldApplyQty) {
    await client.query(
      `UPDATE inventory
       SET quantity = $1,
           min_quantity = CASE WHEN $2::boolean THEN $3 ELSE min_quantity END,
           updated_at = now()
       WHERE id = $4`,
      [targetQty, hasMinQtyUpdate, params.minQty ?? 5, invRes.rows[0].id]
    );
  } else if (hasMinQtyUpdate) {
    await client.query(
      `UPDATE inventory SET min_quantity = $1, updated_at = now() WHERE id = $2`,
      [params.minQty, invRes.rows[0].id]
    );
  }

  if (shouldApplyQty && targetQty !== undefined) {
<<<<<<< ours
    await client.query(
      `INSERT INTO inventory_movements (
         store_id, product_id, variant_id, quantity_change, previous_quantity,
         new_quantity, movement_type, reference_id, notes, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
=======
    let sealUnitCost: number | null = null;
    let sealRate: number | null = null;
    if (delta > 0) {
      const costRes = await client.query<{ unit_cost: string | number | null; rate: string | number | null }>(
        `SELECT COALESCE(pv.cost_price, p.cost_price, 0)::numeric(14,4) AS unit_cost,
                GREATEST(COALESCE((SELECT NULLIF(exchange_rate, 0) FROM settings WHERE key = 'general' LIMIT 1), 1.0000), 0.0001)::numeric(12,4) AS rate
         FROM products p
         LEFT JOIN product_variants pv ON pv.id = $2 AND pv.product_id = p.id
         WHERE p.id = $1 LIMIT 1`,
        [params.productId, params.variantId]
      );
      sealUnitCost = Math.max(0, Number(costRes.rows[0]?.unit_cost ?? 0));
      sealRate = Math.max(Number(costRes.rows[0]?.rate ?? 1), 0.0001);
    }

    await client.query(
      `INSERT INTO inventory_movements (
         store_id, product_id, variant_id, quantity_change, previous_quantity,
         new_quantity, movement_type, reference_id, notes, created_by,
         unit_cost_primary, exchange_rate_applied
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
>>>>>>> theirs
      [
        params.storeId,
        params.productId,
        params.variantId,
        delta,
        prevQty,
        targetQty,
        params.isNewVariant ? 'INITIAL_STOCK' : 'MANUAL_ADJUSTMENT',
        `PRODUCT_EDIT:${params.productId}`,
        params.movementNotes,
        params.createdBy,
<<<<<<< ours
=======
        sealUnitCost,
        sealRate,
>>>>>>> theirs
      ]
    );
  }
}

const productVariantInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1, 'Nombre de variante requerido'),
  sku: z.string().optional().nullable(),
  size: z.string().optional().nullable(),
  protein: z.string().optional().nullable(),
  price: z.number().positive('El precio de la variante debe ser mayor a 0').optional(),
  price_adjustment_primary: z.number().optional(),
  stock: z.number().nonnegative().optional().default(0),
  is_default: z.boolean().optional().default(false),
  recipe_items: z.array(z.object({
    raw_material_id: z.string(),
    quantity: z.number().positive(),
    waste_pct: z.number().min(0).max(100).optional().default(0),
  })).optional(),
}).refine(
  (v) => v.price !== undefined || v.price_adjustment_primary !== undefined,
  { message: 'Cada variante requiere price o price_adjustment_primary' }
);

const optionalIsoDateSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v && v.length > 0 ? v : null))
  .refine((v) => v === null || !Number.isNaN(Date.parse(v)), 'Fecha promocional inválida');

const updateProductSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  slug: z.string().min(2).max(200).regex(/^[a-z0-9-]+$/).optional(),
  description: z.string().optional().nullable(),
  sku: z.string().optional().nullable(),
  barcode: z.string().optional().nullable(),
  category_id: z.string().optional().nullable(),
  price_primary: z.number().nonnegative('El precio no puede ser negativo').optional(),
  price_usd: z.number().nonnegative('El precio no puede ser negativo').optional(),
  cost_price: z.number().nonnegative('El costo no puede ser negativo').optional().nullable(),
  is_tax_exempt: z.boolean().optional(),
  track_inventory: z.boolean().optional(),
  current_stock: z.number().nonnegative('El stock no puede ser negativo').optional(),
  min_stock_alert: z.number().nonnegative('El stock mínimo no puede ser negativo').optional(),
  is_active: z.boolean().optional(),
  image_url: z.string().optional().nullable(),
  store_id: z.string().uuid().optional().nullable(),
  price_override: z.number().nonnegative('El precio local no puede ser negativo').optional().nullable(),
  promo_price_primary: z.number().nonnegative('El precio promocional no puede ser negativo').optional().nullable(),
  promo_starts_at: optionalIsoDateSchema,
  promo_ends_at: optionalIsoDateSchema,
  store_is_available: z.boolean().optional(),
  // Campos gastronómicos (Plugin Food Service)
  is_dish: z.boolean().optional(),
  stock_control_mode: z.enum(['UNLIMITED', 'SIMPLE', 'RAW_MATERIAL']).optional(),
  variants: z.array(productVariantInputSchema).optional(),
  modifier_group_ids: z.array(z.string()).optional(),
  recipe_items: z.array(z.object({
    raw_material_id: z.string(),
    quantity: z.number().positive(),
    waste_pct: z.number().min(0).max(100).optional().default(0),
  })).optional(),
}).refine(
  (d) => !d.promo_starts_at || !d.promo_ends_at || Date.parse(d.promo_ends_at) > Date.parse(d.promo_starts_at),
  { message: 'La fecha de fin de promoción debe ser posterior al inicio', path: ['promo_ends_at'] }
);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'ID de producto');
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;
    const activeStoreId = await resolveOperationalStoreId(ctx, request.nextUrl.searchParams.get('store_id'));

    const isBatchesActive = ctx.activePlugins.includes('inventory_batches');
    const product = await withTenantDb(schema, null, async (client) => {
      const res = await client.query(
        `SELECT p.*, p.price_primary as price_usd, c.name as category_name,
                COALESCE(i.quantity, p.current_stock)::numeric as current_stock,
                COALESCE(i.in_transit_quantity, 0)::numeric as in_transit_quantity,
                COALESCE(i.quarantine_quantity, 0)::numeric as quarantine_quantity,
                COALESCE(i.min_quantity, p.min_stock_alert)::numeric as min_stock_alert,
                i.max_quantity::numeric as max_quantity,
                i.location_bin,
                COALESCE((SELECT primary_currency FROM settings WHERE key = 'general' LIMIT 1), 'USD') as primary_currency,
                spo.price_override,
                spo.promo_price_primary,
                spo.promo_starts_at,
                spo.promo_ends_at,
                fn_effective_product_price(
                  p.price_primary, spo.price_override, spo.promo_price_primary, spo.promo_starts_at, spo.promo_ends_at
                ) as effective_price_primary,
                COALESCE(spo.is_available, true) as store_is_available${isBatchesActive ? `,
                CASE WHEN ibs.product_id IS NULL THEN NULL ELSE jsonb_build_object(
                  'is_batch_tracked', ibs.is_batch_tracked,
                  'dispatch_strategy', ibs.dispatch_strategy,
                  'require_batch_selection', ibs.require_batch_selection,
                  'block_expired_sales', ibs.block_expired_sales,
                  'alert_days_before_expiry', ibs.alert_days_before_expiry
                ) END as batch_settings` : ', NULL::jsonb as batch_settings'}
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN inventory i ON i.product_id = p.id AND i.variant_id IS NULL AND i.store_id = $2
         LEFT JOIN store_product_overrides spo ON spo.product_id = p.id AND spo.store_id = $2
         ${isBatchesActive ? 'LEFT JOIN ib_product_settings ibs ON ibs.product_id = p.id' : ''}
         WHERE p.id = $1`,
        [id, activeStoreId]
      );
      return res.rows[0] ?? null;
    });

    if (!product) {
      return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 });
    }

    return NextResponse.json({ ...product, is_inventory_batches_active: isBatchesActive });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.statusCode }
      );
    }
    console.error('Error fetching product:', error);
    return NextResponse.json(
      { error: 'Error interno' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'ID de producto');
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;
    const body = await request.json();

    // Soporte para restaurar producto archivado (soft-deleted)
    if (body.restore === true) {
      assertGlobalStoreAccess(ctx, 'restauración global de productos');
      await withTenantDb(schema, null, async (client) => {
        const cur = await client.query(`SELECT deleted_at FROM products WHERE id = $1 LIMIT 1`, [id]);
        if ((cur.rowCount || 0) > 0 && cur.rows[0].deleted_at) {
          await assertTenantPlanQuota(client, tenant.id, 'products', 1);
        }
        await client.query(
          `UPDATE products 
           SET deleted_at = NULL, is_active = true, updated_at = now() 
           WHERE id = $1`,
          [id]
        );
      });
      invalidateTenantCache(slug, 'catalog');
      return NextResponse.json({ success: true, restored: true });
    }

    const parsed = updateProductSchema.safeParse(body);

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
    const {
      variants,
      modifier_group_ids,
      recipe_items,
      is_dish,
      stock_control_mode,
      price_usd,
      store_id,
      price_override,
      promo_price_primary,
      promo_starts_at,
      promo_ends_at,
      store_is_available,
      ...rawProductFields
    } = data;

    const hasGlobalCatalogMutation =
      variants !== undefined ||
      modifier_group_ids !== undefined ||
      recipe_items !== undefined ||
      is_dish !== undefined ||
      stock_control_mode !== undefined ||
      price_usd !== undefined ||
      Object.entries(rawProductFields).some(
        ([k, v]) => v !== undefined && k !== 'current_stock' && k !== 'min_stock_alert'
      );
    if (hasGlobalCatalogMutation) {
      assertGlobalStoreAccess(ctx, 'modificación del catálogo global de productos');
    }

    const targetStoreId = await resolveOperationalStoreId(ctx, store_id || null);

    const productFields: Record<string, unknown> = { ...rawProductFields };
    if (typeof productFields.image_url === 'string') {
      productFields.image_url = productFields.image_url.trim() || null;
    }
    if (productFields.price_primary === undefined && price_usd !== undefined) {
      productFields.price_primary = price_usd;
    }

    const requestedBranchStock =
      typeof productFields.current_stock === 'number' ? productFields.current_stock : undefined;
    const requestedMinAlert =
      typeof productFields.min_stock_alert === 'number' ? productFields.min_stock_alert : undefined;

    const hasVariants = Boolean(variants && variants.length > 0);
    if (hasVariants && variants) {
      if (
        is_dish === true &&
        productFields.price_primary === undefined &&
        variants.every((v) => v.price !== undefined)
      ) {
        productFields.price_primary = Math.min(...variants.map((v) => v.price as number));
      }
      if (is_dish) {
        if (stock_control_mode === 'UNLIMITED') {
          productFields.track_inventory = false;
        } else if (stock_control_mode === 'RAW_MATERIAL') {
          productFields.track_inventory = false;
        } else if (stock_control_mode === 'SIMPLE') {
          productFields.track_inventory = true;
        }
      }
    }

    // No pisar el acumulado global products.current_stock con el stock de 1 sola sede: lo recalcula trg_sync_product_stock
<<<<<<< ours
    if (targetStoreId && (requestedBranchStock !== undefined || hasVariants)) {
=======
    if (requestedBranchStock !== undefined || hasVariants) {
>>>>>>> theirs
      delete productFields.current_stock;
    }
    if (targetStoreId && !isGlobalStoreAccess(ctx)) {
      delete productFields.min_stock_alert;
    }

<<<<<<< ours
    const fields: string[] = [];
    const values: unknown[] = [];
    let paramIndex = 1;
=======
    const isBatchesActive = ctx.activePlugins.includes('inventory_batches');
>>>>>>> theirs

    await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      // Jerarquía global de locks (C-06): products -> product_variants -> inventory
      const prodLock = await client.query<{ id: string; price_primary: string | number }>(
        `SELECT id, price_primary FROM products WHERE id = $1 FOR UPDATE`,
        [id]
      );
      if ((prodLock.rowCount || 0) === 0) {
        throw new TenantAuthError('Producto no encontrado', 404);
      }
      const existingPricePrimary = Number(prodLock.rows[0].price_primary ?? 0);

      if (productFields.current_stock !== undefined) {
        const hasInvRes = await client.query<{ exists_inv: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM inventory WHERE product_id = $1) AS exists_inv`,
          [id]
        );
        if (hasInvRes.rows[0]?.exists_inv) {
          delete productFields.current_stock;
        }
      }

      const fields: string[] = [];
      const values: unknown[] = [];
      let paramIndex = 1;

      for (const [key, value] of Object.entries(productFields)) {
        if (value !== undefined) {
          fields.push(`${key} = $${paramIndex}`);
          values.push(value);
          paramIndex++;
        }
      }

      values.push(id);

<<<<<<< ours
    await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      // Jerarquía global de locks (C-06): products -> product_variants -> inventory
      const prodLock = await client.query<{ id: string; price_primary: string | number }>(
        `SELECT id, price_primary FROM products WHERE id = $1 FOR UPDATE`,
        [id]
      );
      if ((prodLock.rowCount || 0) === 0) {
        throw new TenantAuthError('Producto no encontrado', 404);
      }
      const existingPricePrimary = Number(prodLock.rows[0].price_primary ?? 0);

=======
>>>>>>> theirs
      let isBatchTrackedSku = false;
      if (isBatchesActive) {
        const ibCfg = await queryOptionalWithSavepoint<{ is_batch_tracked: boolean }>(
          client,
          'sp_ib_product_cfg',
          `SELECT is_batch_tracked FROM ib_product_settings WHERE product_id = $1 LIMIT 1`,
          [id]
        );
        isBatchTrackedSku = Boolean(ibCfg?.rows[0]?.is_batch_tracked);
      }

      if (fields.length > 0) {
        await client.query(
          `UPDATE products SET ${fields.join(', ')}, updated_at = now() WHERE id = $${paramIndex}`,
          values
        );
      } else if (variants !== undefined || modifier_group_ids !== undefined || recipe_items !== undefined) {
        await client.query(`UPDATE products SET updated_at = now() WHERE id = $1`, [id]);
      }

      // 1. Sincronizar Variantes de Plato por UPSERT + desactivación lógica (sin destruir inventario multi-sede ni FKs)
      if (variants !== undefined) {
        const keptVariantIds: string[] = [];
        if (variants.length > 0) {
          const effectiveBasePrice =
            productFields.price_primary !== undefined
              ? Number(productFields.price_primary)
              : existingPricePrimary;
          for (let i = 0; i < variants.length; i++) {
            const v = variants[i];
            const priceAdj =
              v.price_adjustment_primary !== undefined && v.price === undefined
                ? Number(v.price_adjustment_primary.toFixed(2))
                : is_dish
                  ? Math.max(0, Number(((v.price ?? effectiveBasePrice) - effectiveBasePrice).toFixed(2)))
                  : Number(((v.price ?? effectiveBasePrice) - effectiveBasePrice).toFixed(2));
            const vSku = v.sku || `VAR-${id.slice(0, 4)}-${i + 1}`;
            const vAttributes = {
              size: v.size || '',
              size_label: v.size || '',
              protein: v.protein || '',
              protein_label: v.protein || '',
              is_default: Boolean(v.is_default || i === 0),
              stock_control_mode: stock_control_mode || 'SIMPLE',
            };

            let variantId: string | null = null;
            let isNewVariant = false;
            if (v.id && UUID_REGEX.test(v.id)) {
              const upd = await client.query(
                `UPDATE product_variants
                 SET sku = $1, name = $2, attributes = $3, price_adjustment_primary = $4, is_active = true
                 WHERE id = $5 AND product_id = $6
                 RETURNING id`,
                [vSku, v.name, JSON.stringify(vAttributes), priceAdj, v.id, id]
              );
              variantId = upd.rows[0]?.id || null;
            }

            if (!variantId) {
              isNewVariant = true;
              const initialVarStock = targetStoreId ? 0 : (v.stock ?? 0);
              const ins = await client.query(
                `INSERT INTO product_variants (
                  id, product_id, sku, name, attributes, price_adjustment_primary, current_stock, is_active
                ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, true) RETURNING id`,
                [id, vSku, v.name, JSON.stringify(vAttributes), priceAdj, initialVarStock]
              );
              variantId = ins.rows[0].id as string;
            }
            keptVariantIds.push(variantId);

            // Actualizar stock SOLO en la sucursal objetivo bajo FOR UPDATE + Kardex (trg_sync_product_stock consolida totales)
            if (targetStoreId) {
              await adjustBranchInventoryWithKardex(client, {
                storeId: targetStoreId,
                productId: id,
                variantId,
                targetQty: v.stock ?? 0,
                isBatchTrackedSku,
                batchErrorMsg: `La variante "${v.name}" controla existencias por Lotes. Gestione sus unidades desde Lotes, CxP, Cuarentena o Mermas.`,
                isNewVariant,
                movementNotes: isNewVariant
                  ? `Stock inicial al crear variante ${v.name}`
                  : `Ajuste manual de stock en variante ${v.name}`,
                createdBy: ctx.staffProfileId,
              });
            }

            if (v.recipe_items && v.recipe_items.length > 0) {
              await client.query(`DELETE FROM fs_recipes WHERE product_id = $1 AND variant_id = $2`, [id, variantId]);
              const recRes = await client.query(
                `INSERT INTO fs_recipes (id, product_id, variant_id, name, yield_portions)
                 VALUES (gen_random_uuid(), $1, $2, $3, 1.0) RETURNING id`,
                [id, variantId, `Receta ${v.name}`]
              );
              const recipeId = recRes.rows[0].id as string;
              await insertRecipeItemsBatch(client, recipeId, v.recipe_items);
            }
          }
        }

        // Desactivar lógicamente las variantes removidas (trg_sync_product_stock_on_variant recalcula products.current_stock)
        if (keptVariantIds.length > 0) {
          await client.query(
            `UPDATE product_variants SET is_active = false WHERE product_id = $1 AND id != ALL($2::uuid[])`,
            [id, keptVariantIds]
          );
        } else {
          await client.query(
            `UPDATE product_variants SET is_active = false WHERE product_id = $1`,
            [id]
          );
        }
      } else if (targetStoreId && (requestedBranchStock !== undefined || requestedMinAlert !== undefined)) {
        // Producto simple sin variantes: actualizar stock bajo FOR UPDATE + Kardex (trg_sync_product_stock consolida totales)
        await adjustBranchInventoryWithKardex(client, {
          storeId: targetStoreId,
          productId: id,
          variantId: null,
          targetQty: requestedBranchStock,
          minQty: requestedMinAlert,
          isBatchTrackedSku,
          batchErrorMsg:
            'Este producto controla existencias por Lotes. Registre un Lote Manual, Cuarentena o Merma en lugar de editar el stock directo.',
          isNewVariant: false,
          movementNotes: 'Ajuste manual de stock al editar producto',
          createdBy: ctx.staffProfileId,
        });
      }

      // 1b. Guardar overrides locales y promociones programadas por sucursal
      const hasOverrideMutation =
        price_override !== undefined ||
        store_is_available !== undefined ||
        promo_price_primary !== undefined ||
        promo_starts_at !== undefined ||
        promo_ends_at !== undefined;

      if (targetStoreId && hasOverrideMutation) {
        await client.query(
          `INSERT INTO store_product_overrides (
             store_id, product_id, is_available, price_override,
             promo_price_primary, promo_starts_at, promo_ends_at, updated_at
           )
           VALUES ($1, $2, COALESCE($3::boolean, true), $4::numeric, $5::numeric, $6::timestamptz, $7::timestamptz, now())
           ON CONFLICT (store_id, product_id)
           DO UPDATE SET
             is_available = CASE WHEN $8::boolean THEN EXCLUDED.is_available ELSE store_product_overrides.is_available END,
             price_override = CASE WHEN $9::boolean THEN EXCLUDED.price_override ELSE store_product_overrides.price_override END,
             promo_price_primary = CASE WHEN $10::boolean THEN EXCLUDED.promo_price_primary ELSE store_product_overrides.promo_price_primary END,
             promo_starts_at = CASE WHEN $11::boolean THEN EXCLUDED.promo_starts_at ELSE store_product_overrides.promo_starts_at END,
             promo_ends_at = CASE WHEN $12::boolean THEN EXCLUDED.promo_ends_at ELSE store_product_overrides.promo_ends_at END,
             updated_at = now()`,
          [
            targetStoreId,
            id,
            store_is_available ?? null,
            price_override ?? null,
            promo_price_primary ?? null,
            promo_starts_at ?? null,
            promo_ends_at ?? null,
            store_is_available !== undefined,
            price_override !== undefined,
            promo_price_primary !== undefined,
            promo_starts_at !== undefined,
            promo_ends_at !== undefined,
          ]
        );
      }

      // 2. Sincronizar Grupos de Modificadores (Salsas / Bebidas)
      if (modifier_group_ids !== undefined) {
        await client.query(`DELETE FROM fs_product_groups WHERE product_id = $1`, [id]);
        await insertProductGroupsBatch(client, id, modifier_group_ids);
      }

      // 3. Sincronizar Receta Base
      if (recipe_items !== undefined && (!variants || variants.length === 0)) {
        await client.query(`DELETE FROM fs_recipes WHERE product_id = $1 AND variant_id IS NULL`, [id]);
        if (recipe_items.length > 0) {
          const baseRecRes = await client.query(
            `INSERT INTO fs_recipes (id, product_id, variant_id, name, yield_portions)
             VALUES (gen_random_uuid(), $1, NULL, $2, 1.0) RETURNING id`,
            [id, `Receta ${productFields.name || 'Platillo'}`]
          );
          const baseRecId = baseRecRes.rows[0].id as string;
          await insertRecipeItemsBatch(client, baseRecId, recipe_items);
        }
      }
    });

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json({ success: true });
  } catch (error) {
    return safeApiErrorResponse(error, 'Error actualizando producto', {
      defaultStatus: 500,
      logLabel: '[products PATCH]',
    });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    assertValidUuid(id, 'ID de producto');
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    assertGlobalStoreAccess(ctx, 'archivo global de productos');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;

    // Eliminación lógica canónica (Soft-Delete)
    // Marca deleted_at = now() y desactiva el producto sin eliminar registros físicos,
    // preservando la integridad referencial de order_items e historial de inventario.
    const result = await withTenantDb(schema, null, async (client) => {
      const res = await client.query(
        `UPDATE products 
         SET deleted_at = now(), is_active = false, updated_at = now() 
         WHERE id = $1 AND deleted_at IS NULL 
         RETURNING id, name, deleted_at`,
        [id]
      );
      return res.rows[0];
    });

    if (!result) {
      return NextResponse.json({ error: 'Producto no encontrado o ya archivado' }, { status: 404 });
    }

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json({ success: true, softDeleted: true, deletedProduct: result });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.statusCode }
      );
    }
    console.error('Error deleting product:', error);
    return NextResponse.json(
      { error: 'Error interno' },
      { status: 500 }
    );
  }
}
