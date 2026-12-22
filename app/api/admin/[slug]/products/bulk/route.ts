import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import {
  assertGlobalStoreAccess,
  assertTenantPlanQuota,
  requireTenantStaffApi,
  resolveOperationalStoreId,
} from '@/lib/auth/tenant-guard';
import { safeApiErrorResponse } from '@/lib/security/http-sanitize';
import { writeTenantAuditLog } from '@/lib/payment-methods';
import { extractIdempotencyKey } from '@/lib/idempotency';
import { invalidateTenantCache } from '@/lib/tenant';
import { slugify } from '@/lib/utils';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const bulkProductItemSchema = z.object({
  name: z.string().max(240).optional().default(''),
  category_name: z.string().max(120).optional().nullable(),
  price_primary: z.coerce.number().finite().min(0).optional(),
  price_usd: z.coerce.number().finite().min(0).optional(),
<<<<<<< ours
=======
  cost_price: z.coerce.number().finite().min(0).optional(),
>>>>>>> theirs
  current_stock: z.coerce.number().finite().min(0).optional(),
  min_stock_alert: z.coerce.number().finite().min(0).optional(),
  sku: z.string().max(100).optional().nullable(),
  barcode: z.string().max(100).optional().nullable(),
  is_tax_exempt: z.boolean().optional(),
  description: z.string().max(2000).optional().nullable(),
});

const bulkImportSchema = z.object({
  store_id: z.string().uuid().optional().nullable(),
  idempotency_key: z.string().trim().min(4).max(120).optional().nullable(),
  products: z
    .array(bulkProductItemSchema)
    .min(1, 'No se enviaron productos para importar')
    .max(500, 'Máximo 500 productos permitidos por importación masiva'),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const ctx = await requireTenantStaffApi(slug, 'inventory');
    assertGlobalStoreAccess(ctx, 'importación masiva de productos en catálogo global');
    const { tenant } = ctx;
    const schema = tenant.db_schema_name;
    const body = await request.json();

    const headerKey = extractIdempotencyKey(body?.idempotency_key, request.headers);
    const parsed = bulkImportSchema.safeParse({
      ...body,
      idempotency_key: headerKey ?? body?.idempotency_key,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Datos de importación masiva inválidos' },
        { status: 400 }
      );
    }

    const validItems = parsed.data.products.filter((item) => Boolean((item.name || '').trim()));
    if (validItems.length === 0) {
      return NextResponse.json({ error: 'No se enviaron productos válidos para importar' }, { status: 400 });
    }

    const idempKey = parsed.data.idempotency_key ?? headerKey ?? null;
    const storeId = await resolveOperationalStoreId(ctx, parsed.data.store_id ?? null);

    const out = await withTenantDb(schema, ctx.staffProfileId, async (client) => {
      if (idempKey) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`products_bulk:${idempKey}`]);
        const prev = await client.query(
          `SELECT new_data FROM audit_logs
           WHERE action = 'PRODUCTS_BULK_IMPORT' AND entity = 'products_bulk' AND entity_id = $1
           LIMIT 1`,
          [idempKey]
        );
        if ((prev.rowCount || 0) > 0) {
          const prevData = (prev.rows[0]?.new_data || {}) as { count?: number };
          return { count: Number(prevData.count || 0), idempotent: true };
        }
      }

      await assertTenantPlanQuota(client, tenant.id, 'products', validItems.length);

      // 1. Precargar categorías y slugs existentes secuencialmente sobre PoolClient único (0 N+1)
      const catRes = await client.query(`SELECT id, lower(name) as name_lower, slug FROM categories WHERE deleted_at IS NULL`);
      const slugRes = await client.query(`SELECT slug FROM products WHERE deleted_at IS NULL`);
      const catMap = new Map<string, string>();
      const catBySlug = new Map<string, string>();
      for (const row of catRes.rows) {
        catMap.set(row.name_lower, row.id);
        if (row.slug) catBySlug.set(String(row.slug), row.id);
      }
      const existingSlugs = new Set<string>(slugRes.rows.map((r: { slug: string }) => r.slug));

      // 2. Crear categorías faltantes en 1 solo batch UNNEST (sin sobrescribir existentes)
      const missingCats = new Map<string, { name: string; slug: string }>();
      for (const item of validItems) {
        const catName = (item.category_name || '').trim();
        if (!catName) continue;
        const lower = catName.toLowerCase();
        const catSlug = slugify(catName) || `cat-${Date.now()}-${missingCats.size}`;
        if (!catMap.has(lower) && !catBySlug.has(catSlug) && !missingCats.has(lower)) {
          missingCats.set(lower, { name: catName, slug: catSlug });
        } else if (!catMap.has(lower) && catBySlug.has(catSlug)) {
          catMap.set(lower, catBySlug.get(catSlug)!);
        }
      }
      if (missingCats.size > 0) {
        const catNames = Array.from(missingCats.values()).map((c) => c.name);
        const catSlugs = Array.from(missingCats.values()).map((c) => c.slug);
        await client.query(
          `INSERT INTO categories (name, slug, sort_order, is_active)
           SELECT n, s, 0, true FROM UNNEST($1::text[], $2::text[]) AS t(n, s)
           ON CONFLICT (slug) WHERE deleted_at IS NULL DO NOTHING`,
          [catNames, catSlugs]
        );
        const resolvedCats = await client.query(
          `SELECT id, lower(name) AS name_lower, slug
           FROM categories
           WHERE deleted_at IS NULL AND slug = ANY($1::text[])`,
          [catSlugs]
        );
        for (const row of resolvedCats.rows) {
          catMap.set(row.name_lower, row.id);
          if (row.slug) catBySlug.set(String(row.slug), row.id);
        }
        for (const c of missingCats.values()) {
          const cid = catBySlug.get(c.slug);
          if (cid && !catMap.has(c.name.toLowerCase())) {
            catMap.set(c.name.toLowerCase(), cid);
          }
        }
      }

      // 3. Preparar arreglos columnares en memoria (0 queries por fila)
      const names: string[] = [];
      const slugs: string[] = [];
      const categoryIds: Array<string | null> = [];
      const prices: number[] = [];
      const costs: number[] = [];
      const stocks: number[] = [];
      const minAlerts: number[] = [];
      const skus: Array<string | null> = [];
      const barcodes: Array<string | null> = [];
      const taxExempts: boolean[] = [];
      const descriptions: Array<string | null> = [];

      for (const item of validItems) {
        const rawName = (item.name || '').trim();
        const baseSlug = slugify(rawName) || `prod-${Date.now()}`;
        let finalSlug = baseSlug;
        let counter = 1;
        while (existingSlugs.has(finalSlug)) {
          finalSlug = `${baseSlug}-${counter++}`;
        }
        existingSlugs.add(finalSlug);

        const catLower = (item.category_name || '').trim().toLowerCase();
        names.push(rawName);
        slugs.push(finalSlug);
        categoryIds.push(catLower ? (catMap.get(catLower) ?? null) : null);
        prices.push(Math.max(0.01, Number(item.price_primary ?? item.price_usd) || 0.01));
        costs.push(Math.max(0, Number(item.cost_price) || 0));
        stocks.push(Math.max(0, Number(item.current_stock) || 0));
        minAlerts.push(Math.max(0, Number(item.min_stock_alert ?? 5) || 5));
        skus.push(item.sku ? item.sku.trim() : null);
        barcodes.push(item.barcode ? item.barcode.trim() : null);
        taxExempts.push(Boolean(item.is_tax_exempt));
        descriptions.push(item.description ? item.description.trim() : null);
      }

      // 4. Insertar todos los productos en 1 solo batch UNNEST
      const insertedRes = await client.query(
        `INSERT INTO products (
           name, slug, category_id, price_primary, cost_price, current_stock, min_stock_alert,
           sku, barcode, is_tax_exempt, description, is_active
         )
         SELECT n, s, c, p, cp, st, ma, sk, bc, te, d, true
         FROM UNNEST(
           $1::text[], $2::text[], $3::uuid[], $4::numeric[], $5::numeric[], $6::numeric[],
           $7::numeric[], $8::text[], $9::text[], $10::boolean[], $11::text[]
         ) AS t(n, s, c, p, cp, st, ma, sk, bc, te, d)
         RETURNING id`,
        [names, slugs, categoryIds, prices, costs, stocks, minAlerts, skus, barcodes, taxExempts, descriptions]
      );

      // 5. Registrar inventario de la sucursal y Kardex INITIAL_STOCK en batches UNNEST
      if (storeId && insertedRes.rows.length > 0) {
        const rateRes = await client.query<{ exchange_rate: string | number | null }>(
          `SELECT COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate FROM settings WHERE key = 'general' LIMIT 1`
        );
        const activeRate = Math.max(Number(rateRes.rows[0]?.exchange_rate ?? 1), 0.0001);
        const prodIds = insertedRes.rows.map((r: { id: string }) => r.id);
        await client.query(
          `INSERT INTO inventory (store_id, product_id, variant_id, quantity, min_quantity)
           SELECT $1::uuid, pid, NULL, qty, mq
           FROM UNNEST($2::uuid[], $3::numeric[], $4::numeric[]) AS t(pid, qty, mq)
           ON CONFLICT ON CONSTRAINT uq_inventory_store_product_variant
           DO UPDATE SET quantity = EXCLUDED.quantity, min_quantity = EXCLUDED.min_quantity, updated_at = now()`,
          [storeId, prodIds, stocks, minAlerts]
        );
        await client.query(
          `INSERT INTO inventory_movements (
             store_id, product_id, variant_id, quantity_change, previous_quantity,
<<<<<<< ours
             new_quantity, movement_type, reference_id, notes, created_by
           )
           SELECT $1::uuid, pid, NULL, qty, 0.000, qty, 'INITIAL_STOCK', 'BULK_IMPORT',
                  'Carga inicial por importación masiva', $4::uuid
           FROM UNNEST($2::uuid[], $3::numeric[]) AS t(pid, qty)
           WHERE qty > 0.0005`,
          [storeId, prodIds, stocks, ctx.staffProfileId]
=======
             new_quantity, movement_type, reference_id, notes, created_by,
             unit_cost_primary, exchange_rate_applied
           )
           SELECT $1::uuid, pid, NULL, qty, 0.000, qty, 'INITIAL_STOCK', 'BULK_IMPORT',
                  'Carga inicial por importación masiva', $4::uuid,
                  cp::numeric(14,4), $6::numeric(12,4)
           FROM UNNEST($2::uuid[], $3::numeric[], $5::numeric[]) AS t(pid, qty, cp)
           WHERE qty > 0.0005`,
          [storeId, prodIds, stocks, ctx.staffProfileId, costs, activeRate]
>>>>>>> theirs
        );
      }

      if (idempKey) {
        await writeTenantAuditLog(client, {
          actorId: ctx.staffProfileId,
          actorName: ctx.staff.full_name,
          actorRole: ctx.staff.role,
          action: 'PRODUCTS_BULK_IMPORT',
          entity: 'products_bulk',
          entityId: idempKey,
          newData: { count: insertedRes.rows.length },
        });
      }

      return { count: insertedRes.rows.length, idempotent: false };
    });

    if (!out.idempotent) {
      invalidateTenantCache(slug, 'catalog');
    }
    return NextResponse.json({
      success: true,
      count: out.count,
      ...(out.idempotent ? { idempotent: true } : {}),
    });
  } catch (error) {
    return safeApiErrorResponse(error, 'Error al importar productos masivamente', {
      defaultStatus: 500,
      logLabel: '[products/bulk POST]',
    });
  }
}
