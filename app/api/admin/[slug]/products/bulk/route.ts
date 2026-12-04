import { NextRequest, NextResponse } from 'next/server';
import { withTenantDb } from '@/lib/db';
import { assertTenantPlanQuota, requireTenantStaffApi, resolveOperationalStoreId, TenantAuthError } from '@/lib/auth/tenant-guard';
import { invalidateTenantCache } from '@/lib/tenant';
import { slugify } from '@/lib/utils';

export const dynamic = 'force-dynamic';

interface BulkProductRow {
  name: string;
  category_name?: string;
  price_primary?: number;
  price_usd?: number;
  current_stock?: number;
  min_stock_alert?: number;
  sku?: string;
  barcode?: string;
  is_tax_exempt?: boolean;
  description?: string;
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

    const items: BulkProductRow[] = Array.isArray(body.products) ? body.products : [];

    if (items.length === 0) {
      return NextResponse.json({ error: 'No se enviaron productos para importar' }, { status: 400 });
    }

    const validItems = items.filter((item) => Boolean((item.name || '').trim()));
    if (validItems.length === 0) {
      return NextResponse.json({ error: 'No se enviaron productos válidos para importar' }, { status: 400 });
    }

    const storeId = await resolveOperationalStoreId(ctx, typeof body.store_id === 'string' ? body.store_id : null);

    const insertedCount = await withTenantDb(schema, null, async (client) => {
      await assertTenantPlanQuota(client, tenant.id, 'products', validItems.length);

      // 1. Precargar categorías y slugs existentes en 1 sola ronda paralela (0 N+1)
      const [catRes, slugRes] = await Promise.all([
        client.query(`SELECT id, lower(name) as name_lower FROM categories WHERE deleted_at IS NULL`),
        client.query(`SELECT slug FROM products WHERE deleted_at IS NULL`),
      ]);
      const catMap = new Map<string, string>();
      for (const row of catRes.rows) {
        catMap.set(row.name_lower, row.id);
      }
      const existingSlugs = new Set<string>(slugRes.rows.map((r: { slug: string }) => r.slug));

      // 2. Crear categorías faltantes en 1 solo batch UNNEST
      const missingCats = new Map<string, { name: string; slug: string }>();
      for (const item of validItems) {
        const catName = (item.category_name || '').trim();
        if (!catName) continue;
        const lower = catName.toLowerCase();
        if (!catMap.has(lower) && !missingCats.has(lower)) {
          missingCats.set(lower, { name: catName, slug: slugify(catName) || `cat-${Date.now()}-${missingCats.size}` });
        }
      }
      if (missingCats.size > 0) {
        const catNames = Array.from(missingCats.values()).map((c) => c.name);
        const catSlugs = Array.from(missingCats.values()).map((c) => c.slug);
        const insCats = await client.query(
          `INSERT INTO categories (name, slug, sort_order, is_active)
           SELECT n, s, 0, true FROM UNNEST($1::text[], $2::text[]) AS t(n, s)
           ON CONFLICT (slug) WHERE deleted_at IS NULL DO UPDATE SET name = EXCLUDED.name
           RETURNING id, lower(name) as name_lower`,
          [catNames, catSlugs]
        );
        for (const row of insCats.rows) {
          catMap.set(row.name_lower, row.id);
        }
      }

      // 3. Preparar arreglos columnares en memoria (0 queries por fila)
      const names: string[] = [];
      const slugs: string[] = [];
      const categoryIds: Array<string | null> = [];
      const prices: number[] = [];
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
           name, slug, category_id, price_primary, current_stock, min_stock_alert,
           sku, barcode, is_tax_exempt, description, is_active
         )
         SELECT n, s, c, p, st, ma, sk, bc, te, d, true
         FROM UNNEST(
           $1::text[], $2::text[], $3::uuid[], $4::numeric[], $5::numeric[],
           $6::numeric[], $7::text[], $8::text[], $9::boolean[], $10::text[]
         ) AS t(n, s, c, p, st, ma, sk, bc, te, d)
         RETURNING id`,
        [names, slugs, categoryIds, prices, stocks, minAlerts, skus, barcodes, taxExempts, descriptions]
      );

      // 5. Registrar inventario de la sucursal en 1 solo batch UNNEST
      if (storeId && insertedRes.rows.length > 0) {
        const prodIds = insertedRes.rows.map((r: { id: string }) => r.id);
        await client.query(
          `INSERT INTO inventory (store_id, product_id, variant_id, quantity, min_quantity)
           SELECT $1::uuid, pid, NULL, qty, mq
           FROM UNNEST($2::uuid[], $3::numeric[], $4::numeric[]) AS t(pid, qty, mq)
           ON CONFLICT ON CONSTRAINT uq_inventory_store_product_variant
           DO UPDATE SET quantity = EXCLUDED.quantity, min_quantity = EXCLUDED.min_quantity, updated_at = now()`,
          [storeId, prodIds, stocks, minAlerts]
        );
      }

      return insertedRes.rows.length;
    });

    invalidateTenantCache(slug, 'catalog');
    return NextResponse.json({ success: true, count: insertedCount });
  } catch (error) {
    if (error instanceof TenantAuthError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.statusCode }
      );
    }
    console.error('Error in bulk import:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error al importar productos masivamente' },
      { status: 500 }
    );
  }
}
