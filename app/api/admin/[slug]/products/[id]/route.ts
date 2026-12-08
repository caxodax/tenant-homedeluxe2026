import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertTenantPlanQuota,
  assertValidUuid,
  requireTenantStaffApi,
  resolveOperationalStoreId,
  TenantAuthError,
  UUID_REGEX,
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

    const targetStoreId = await resolveOperationalStoreId(ctx, store_id || null);

    const productFields: Record<string, any> = { ...rawProductFields };
    if (productFields.price_primary === undefined && price_usd !== undefined) {
      productFields.price_primary = price_usd;
    }

    const requestedBranchStock = productFields.current_stock;
    const requestedMinAlert = productFields.min_stock_alert;

    const hasVariants = Boolean(variants && variants.length > 0);
    if (hasVariants && variants) {
      const basePrice = Math.min(...variants.map((v) => v.price));
      productFields.price_primary = basePrice;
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

    // No pisar el acumulado global products.current_stock con el stock de 1 sola sede: se recalcula desde SUM(inventory) abajo
    if (targetStoreId && (requestedBranchStock !== undefined || hasVariants)) {
      delete productFields.current_stock;
    }

    const fields: string[] = [];
    const values: any[] = [];
    let paramIndex = 1;

    for (const [key, value] of Object.entries(productFields)) {
      if (value !== undefined) {
        fields.push(`${key} = $${paramIndex}`);
        values.push(value);
        paramIndex++;
      }
    }

    values.push(id);

    const isBatchesActive = ctx.activePlugins.includes('inventory_batches');

    await withTenantDb(schema, null, async (client) => {
      let isBatchTrackedSku = false;
      if (isBatchesActive) {
        const ibCfg = await client.query(
          `SELECT is_batch_tracked FROM ib_product_settings WHERE product_id = $1 LIMIT 1`,
          [id]
        ).catch(() => ({ rows: [] as Array<{ is_batch_tracked: boolean }> }));
        isBatchTrackedSku = Boolean(ibCfg.rows[0]?.is_batch_tracked);
      }

      if (isBatchTrackedSku && targetStoreId) {
        if (variants === undefined && requestedBranchStock !== undefined) {
          const curInv = await client.query(
            `SELECT COALESCE(quantity, 0)::numeric AS qty FROM inventory
             WHERE store_id = $1 AND product_id = $2 AND variant_id IS NULL LIMIT 1`,
            [targetStoreId, id]
          );
          const curQty = Number(curInv.rows[0]?.qty ?? 0);
          if (Math.abs(Number(requestedBranchStock) - curQty) > 0.0005) {
            throw new TenantAuthError(
              'Este producto controla existencias por Lotes. Registre un Lote Manual, Cuarentena o Merma en lugar de editar el stock directo.',
              409,
              'BATCH_TRACKED_STOCK_LOCKED'
            );
          }
        } else if (variants !== undefined && variants.length > 0) {
          for (const v of variants) {
            if (v.id && UUID_REGEX.test(v.id) && v.stock !== undefined) {
              const curVInv = await client.query(
                `SELECT COALESCE(quantity, 0)::numeric AS qty FROM inventory
                 WHERE store_id = $1 AND product_id = $2 AND variant_id = $3 LIMIT 1`,
                [targetStoreId, id, v.id]
              );
              const curVQty = Number(curVInv.rows[0]?.qty ?? 0);
              if (Math.abs(Number(v.stock) - curVQty) > 0.0005) {
                throw new TenantAuthError(
                  `La variante "${v.name}" controla existencias por Lotes. Gestione sus unidades desde Lotes, CxP, Cuarentena o Mermas.`,
                  409,
                  'BATCH_TRACKED_STOCK_LOCKED'
                );
              }
            }
          }
        }
      }

      if (fields.length > 0) {
        await client.query(
          `UPDATE products SET ${fields.join(', ')}, updated_at = now() WHERE id = $${paramIndex}`,
          values
        );
      }

      // 1. Sincronizar Variantes de Plato por UPSERT + desactivación lógica (sin destruir inventario multi-sede ni FKs)
      if (variants !== undefined) {
        const keptVariantIds: string[] = [];
        if (variants.length > 0) {
          const effectiveBasePrice = Number(productFields.price_primary ?? 0);
          for (let i = 0; i < variants.length; i++) {
            const v = variants[i];
            const priceAdj = Math.max(0, Number((v.price - effectiveBasePrice).toFixed(2)));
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
              const ins = await client.query(
                `INSERT INTO product_variants (
                  id, product_id, sku, name, attributes, price_adjustment_primary, current_stock, is_active
                ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, true) RETURNING id`,
                [id, vSku, v.name, JSON.stringify(vAttributes), priceAdj, v.stock ?? 0]
              );
              variantId = ins.rows[0].id as string;
            }
            keptVariantIds.push(variantId);

            // Actualizar stock SOLO en la sucursal objetivo, preservando otras sedes intactas (salvo SKUs con lotes)
            if (targetStoreId && !isBatchTrackedSku) {
              await client.query(
                `INSERT INTO inventory (store_id, product_id, variant_id, quantity, min_quantity)
                 VALUES ($1, $2, $3, $4, 5.000)
                 ON CONFLICT ON CONSTRAINT uq_inventory_store_product_variant
                 DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now()`,
                [targetStoreId, id, variantId, v.stock ?? 0]
              );
              await client.query(
                `UPDATE product_variants
                 SET current_stock = COALESCE((SELECT SUM(quantity) FROM inventory WHERE product_id = $1 AND variant_id = $2), 0)
                 WHERE id = $2`,
                [id, variantId]
              );
            }

            if (v.recipe_items && v.recipe_items.length > 0) {
              await client.query(`DELETE FROM fs_recipes WHERE product_id = $1 AND variant_id = $2`, [id, variantId]);
              const recRes = await client.query(
                `INSERT INTO fs_recipes (id, product_id, variant_id, name, yield_portions)
                 VALUES (gen_random_uuid(), $1, $2, $3, 1.0) RETURNING id`,
                [id, variantId, `Receta ${v.name}`]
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

        // Desactivar lógicamente las variantes removidas en lugar de borrarlas físicamente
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

        if (targetStoreId) {
          await client.query(
            `UPDATE products
             SET current_stock = COALESCE((
               SELECT SUM(i.quantity) FROM inventory i
               JOIN product_variants pv ON pv.id = i.variant_id
               WHERE i.product_id = $1 AND pv.is_active = true
             ), 0), updated_at = now()
             WHERE id = $1`,
            [id]
          );
        }
      } else if (targetStoreId && (requestedBranchStock !== undefined || requestedMinAlert !== undefined)) {
        // Producto simple sin variantes: actualizar stock de la sucursal objetivo y recalcular total agregado
        await client.query(
          `INSERT INTO inventory (store_id, product_id, variant_id, quantity, min_quantity)
           VALUES ($1, $2, NULL, $3, $4)
           ON CONFLICT ON CONSTRAINT uq_inventory_store_product_variant
           DO UPDATE SET
             quantity = CASE WHEN $5::boolean THEN EXCLUDED.quantity ELSE inventory.quantity END,
             min_quantity = CASE WHEN $6::boolean THEN EXCLUDED.min_quantity ELSE inventory.min_quantity END,
             updated_at = now()`,
          [
            targetStoreId,
            id,
            requestedBranchStock ?? 0,
            requestedMinAlert ?? 5,
            requestedBranchStock !== undefined && !isBatchTrackedSku,
            requestedMinAlert !== undefined,
          ]
        );
        await client.query(
          `UPDATE products
           SET current_stock = COALESCE((SELECT SUM(quantity) FROM inventory WHERE product_id = $1 AND variant_id IS NULL), 0),
               updated_at = now()
           WHERE id = $1`,
          [id]
        );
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
        for (const groupId of modifier_group_ids) {
          await client.query(
            `INSERT INTO fs_product_groups (product_id, group_id)
             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [id, groupId]
          );
        }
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
          const baseRecId = baseRecRes.rows[0].id;
          for (const item of recipe_items) {
            await client.query(
              `INSERT INTO fs_recipe_items (recipe_id, raw_material_id, quantity, waste_pct)
               VALUES ($1, $2, $3, $4)
               ON CONFLICT (recipe_id, raw_material_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
              [baseRecId, item.raw_material_id, item.quantity, item.waste_pct || 0]
            );
          }
        }
      }
    });

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.statusCode }
      );
    }
    console.error('Error updating product:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error interno' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await params;
    const { tenant } = await requireTenantStaffApi(slug, 'inventory');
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
