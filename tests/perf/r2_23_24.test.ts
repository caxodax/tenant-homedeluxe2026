import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??=
  'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??=
  '0123456789abcdef0123456789abcdef-r2-23-24-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');
const CP_ROOT = path.resolve(ROOT, '../marketos-control-plane');

class RollbackSentinel extends Error {
  constructor() {
    super('ROLLBACK_R2_23_24_SENTINEL');
  }
}

async function runAdminRolledBack(fn: (client: PoolClient) => Promise<void>): Promise<void> {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
    throw new RollbackSentinel();
  } catch (err) {
    if (!(err instanceof RollbackSentinel)) throw err;
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

async function buildOwnerCookie(slug: string, schema: string): Promise<string> {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');

  const res = await pool.query<{
    id: string;
    role: string;
    full_name: string;
    email: string;
    token_version: number;
  }>(
    `SELECT id, role, full_name, email, COALESCE(token_version, 1)::int AS token_version
     FROM "${schema}".staff_profiles
     WHERE is_active = true AND role = 'OWNER'
     LIMIT 1`
  );
  const staff = res.rows[0];
  assert.ok(staff, `Debe existir OWNER activo en ${schema}`);

  const token = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: staff.id,
    email: staff.email,
    fullName: staff.full_name,
    role: staff.role,
    tenantSlug: slug,
    schemaName: schema,
    ver: Number(staff.token_version || 1),
  });
  return `${STAFF_SESSION_COOKIE}=${token}`;
}

function extractSql(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof (arg as { text?: unknown }).text === 'string') {
    return (arg as { text: string }).text;
  }
  return '';
}

test.after(async () => {
  const { closeAllRedisCacheClients } = await import('@/cache-handler.mjs');
  const { pool } = await import('@/lib/db');
  await closeAllRedisCacheClients();
  await pool.end();
});

test('R2-23 (1): escala >1,000 SKUs — producto #1,050 visible y buscable en Admin Inventario y POS paginado/incremental', async () => {
  const { pool } = await import('@/lib/db');
  const { GET: adminProductsGet } = await import('@/app/api/admin/[slug]/products/route');
  const { GET: posProductsGet } = await import('@/app/api/tenant/[slug]/pos/products/route');
  const {
    fetchPosCatalogSnapshot,
    INITIAL_CATALOG_META,
    POS_CATALOG_PAGE_SIZE,
  } = await import('@/app/t/[slug]/(pos)/pos/pos-actions');

  const cookie = await buildOwnerCookie('homedeluxe2026', 'tenant_homedeluxe2026');
  const skuPrefix = `SKU-R223-${Date.now().toString(36)}-`;
  const slugPrefix = `r223-scale-${Date.now().toString(36)}-`;

  try {
    await pool.query(
      `INSERT INTO "tenant_homedeluxe2026".products (
         name, slug, sku, price_primary, current_stock, is_active, track_inventory
       )
       SELECT
         CASE
           WHEN g = 1050 THEN 'ZZZ Producto Escala 1050'
           WHEN g = 1049 THEN 'ZZZ Producto Escala 1049'
           ELSE 'R223 Producto ' || LPAD(g::text, 4, '0')
         END,
         $1 || g::text,
         $2 || LPAD(g::text, 4, '0'),
         10.00 + (g % 50),
         5,
         true,
         true
       FROM generate_series(1, 1050) AS g`,
      [slugPrefix, skuPrefix]
    );

    const sku1050 = `${skuPrefix}1050`;
    const sku1049 = `${skuPrefix}1049`;

    // 1. Admin Inventario: búsqueda directa del #1,050 + paginación server-side de la última página
    const searchReq = new NextRequest(
      `http://localhost/api/admin/homedeluxe2026/products?q=${encodeURIComponent(sku1050)}&page=1&limit=24&deleted_only=false&skip_meta=1`
    );
    const searchRes = await withNextRequestCookies(
      cookie,
      () => adminProductsGet(searchReq, { params: Promise.resolve({ slug: 'homedeluxe2026' }) }),
      '/api/admin/homedeluxe2026/products'
    );
    assert.equal(searchRes.status, 200);
    const searchData = (await searchRes.json()) as {
      products: Array<{ name: string; sku: string }>;
      pagination: { total: number };
    };
    assert.equal(searchData.products.length, 1);
    assert.equal(searchData.products[0]?.name, 'ZZZ Producto Escala 1050');

    const page1Req = new NextRequest(
      'http://localhost/api/admin/homedeluxe2026/products?page=1&limit=50&deleted_only=false'
    );
    const page1Res = await withNextRequestCookies(
      cookie,
      () => adminProductsGet(page1Req, { params: Promise.resolve({ slug: 'homedeluxe2026' }) }),
      '/api/admin/homedeluxe2026/products'
    );
    assert.equal(page1Res.status, 200);
    const page1Data = (await page1Res.json()) as {
      products: Array<{ name: string }>;
      pagination: { total: number; totalPages: number };
      catalogSummary?: { active_count: number };
    };
    assert.ok(page1Data.pagination.total >= 1050, 'Total admin debe superar 1,050 SKUs');
    assert.ok(page1Data.catalogSummary && page1Data.catalogSummary.active_count >= 1050);

    const lastPageReq = new NextRequest(
      `http://localhost/api/admin/homedeluxe2026/products?page=${page1Data.pagination.totalPages}&limit=50&deleted_only=false&skip_meta=1`
    );
    const lastPageRes = await withNextRequestCookies(
      cookie,
      () => adminProductsGet(lastPageReq, { params: Promise.resolve({ slug: 'homedeluxe2026' }) }),
      '/api/admin/homedeluxe2026/products'
    );
    assert.equal(lastPageRes.status, 200);
    const lastPageData = (await lastPageRes.json()) as {
      products: Array<{ name: string; sku: string }>;
    };
    assert.equal(
      lastPageData.products.some((p) => p.sku === sku1050 && p.name === 'ZZZ Producto Escala 1050'),
      true,
      'La última página de Admin Inventario debe incluir el producto #1,050'
    );

    const adminProductsSrc = fs.readFileSync(
      path.join(ROOT, 'app/api/admin/[slug]/products/route.ts'),
      'utf8'
    );
    assert.match(adminProductsSrc, /paged_products AS \(/);
    assert.match(adminProductsSrc, /pv\.product_id IN \(SELECT id FROM paged_products\)/);

    // 2. POS: descarga completa paginada >1,000 SKUs usando POS_CATALOG_PAGE_SIZE=500 y sync incremental
    const requestedUrls: string[] = [];
    const posFetchAdapter: typeof fetch = async (input) => {
      const rawUrl = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(rawUrl);
      const req = new NextRequest(`http://localhost${rawUrl}`);
      return withNextRequestCookies(
        cookie,
        () => posProductsGet(req, { params: Promise.resolve({ slug: 'homedeluxe2026' }) }),
        rawUrl
      );
    };

    const fullSnap = await fetchPosCatalogSnapshot('homedeluxe2026', INITIAL_CATALOG_META, {
      cachedProducts: [],
      lastSyncedAt: null,
      fetchImpl: posFetchAdapter,
    });
    assert.ok(fullSnap, 'Descarga paginada POS debe retornar catálogo completo');
    assert.equal(POS_CATALOG_PAGE_SIZE, 500);
    assert.ok(fullSnap.products.length >= 1050, `POS cargó solo ${fullSnap.products.length} SKUs`);
    assert.equal(
      fullSnap.products.some((p) => p.sku === sku1050 && p.name === 'ZZZ Producto Escala 1050'),
      true,
      'El POS debe incluir el producto #1,050 superando el techo previo de 1,000 SKUs'
    );
    assert.ok(
      requestedUrls.some((u) => u.includes('keyset=1') && u.includes('cursor=') && u.includes('skip_meta=1'))
    );
    assert.ok(requestedUrls.length >= 3, 'Catálogo POS de 1,050+ SKUs debe requerir >= 3 páginas keyset');

    // Sync incremental: actualizar precio del #1,050 y desactivar #1,049
    const syncMarker = fullSnap.syncedAt!;
    await new Promise((r) => setTimeout(r, 30));
    await pool.query(
      `UPDATE "tenant_homedeluxe2026".products
       SET price_primary = 99.50, updated_at = now()
       WHERE sku = $1`,
      [sku1050]
    );
    await pool.query(
      `UPDATE "tenant_homedeluxe2026".products
       SET is_active = false, updated_at = now()
       WHERE sku = $1`,
      [sku1049]
    );

    requestedUrls.length = 0;
    const incSnap = await fetchPosCatalogSnapshot('homedeluxe2026', fullSnap.nextMeta, {
      cachedProducts: fullSnap.products,
      lastSyncedAt: syncMarker,
      storeId: fullSnap.settings.store_id,
      fetchImpl: posFetchAdapter,
    });
    assert.ok(incSnap);
    assert.equal(requestedUrls.length, 1, 'Sync incremental solo descarga 1 página de deltas');
    assert.ok(requestedUrls[0].includes('updated_since='));
    const updated1050 = incSnap.products.find((p) => p.sku === sku1050);
    assert.ok(updated1050);
    assert.equal(Number(updated1050.price_usd), 99.5);
    assert.equal(
      incSnap.products.some((p) => p.sku === sku1049),
      false,
      'Producto #1,049 desactivado debe purgarse del caché POS vía removed_ids'
    );
  } finally {
    await pool
      .query(`DELETE FROM "tenant_homedeluxe2026".products WHERE sku LIKE $1`, [`${skuPrefix}%`])
      .catch(() => {});
  }
});

test('R2-23 (2): Storefront SSR acotado (120 SKUs), /storefront/products, /orders?skip_metrics=1, single-pass reports y READ ONLY export', async () => {
  const pgMod = await import('pg');
  const ClientProto = pgMod.default.Client.prototype as unknown as {
    query: (...args: unknown[]) => unknown;
  };
  const { pool } = await import('@/lib/db');
  const { getCachedStorefrontCatalog, STOREFRONT_INITIAL_SSR_LIMIT } = await import('@/lib/tenant');
  const { GET: storefrontProductsGet } = await import(
    '@/app/api/tenant/[slug]/storefront/products/route'
  );
  const { GET: ordersGet } = await import('@/app/api/admin/[slug]/orders/route');
  const { GET: exportGet } = await import('@/app/api/admin/[slug]/reports/export/route');

  const cookie = await buildOwnerCookie('homedeluxe2026', 'tenant_homedeluxe2026');
  const skuPrefix = `SKU-R223SF-${Date.now().toString(36)}-`;
  const slugPrefix = `r223-sf-${Date.now().toString(36)}-`;

  try {
    await pool.query(
      `INSERT INTO "tenant_homedeluxe2026".products (
         name, slug, sku, price_primary, current_stock, is_active, track_inventory
       )
       SELECT
         CASE WHEN g = 1050 THEN 'ZZZ Storefront Escala 1050' ELSE 'R223 SF ' || LPAD(g::text, 4, '0') END,
         $1 || g::text,
         $2 || LPAD(g::text, 4, '0'),
         15.00,
         5,
         true,
         true
       FROM generate_series(1, 1050) AS g`,
      [slugPrefix, skuPrefix]
    );

    const ssrCatalog = await getCachedStorefrontCatalog('homedeluxe2026', 'tenant_homedeluxe2026', 0);
    assert.equal(STOREFRONT_INITIAL_SSR_LIMIT, 120);
    assert.equal(ssrCatalog.products.length, 120, 'SSR inicial debe estar acotado a 120 SKUs');
    assert.ok(ssrCatalog.totalProducts >= 1050);
    assert.equal(ssrCatalog.hasMore, true);

    const sku1050 = `${skuPrefix}1050`;
    const sfReq = new NextRequest(
      `http://localhost/api/tenant/homedeluxe2026/storefront/products?q=${encodeURIComponent(sku1050)}`
    );
    const sfRes = await storefrontProductsGet(sfReq, {
      params: Promise.resolve({ slug: 'homedeluxe2026' }),
    });
    assert.equal(sfRes.status, 200);
    const sfData = (await sfRes.json()) as { products: Array<{ sku: string; name: string }> };
    assert.equal(sfData.products.some((p) => p.sku === sku1050), true);

    // Verificar /orders?skip_metrics=1 omite métricas globales
    const ordReq = new NextRequest(
      'http://localhost/api/admin/homedeluxe2026/orders?page=1&limit=15&skip_metrics=1'
    );
    const ordRes = await withNextRequestCookies(
      cookie,
      () => ordersGet(ordReq, { params: Promise.resolve({ slug: 'homedeluxe2026' }) }),
      '/api/admin/homedeluxe2026/orders'
    );
    assert.equal(ordRes.status, 200);
    const ordBody = (await ordRes.json()) as { orders: unknown[]; metrics?: unknown };
    assert.ok(Array.isArray(ordBody.orders));
    assert.equal(ordBody.metrics, undefined);

    // Verificar que /reports/export abre una sola transacción REPEATABLE READ READ ONLY
    const seenBeginSqls: string[] = [];
    const origQuery = ClientProto.query;
    ClientProto.query = function (...args: unknown[]) {
      const sql = extractSql(args[0]).trim();
      if (/^BEGIN/i.test(sql)) seenBeginSqls.push(sql);
      return origQuery.apply(this, args);
    };
    try {
      const expReq = new NextRequest(
        'http://localhost/api/admin/homedeluxe2026/reports/export?preset=30d'
      );
      const expRes = await withNextRequestCookies(
        cookie,
        () => exportGet(expReq, { params: Promise.resolve({ slug: 'homedeluxe2026' }) }),
        '/api/admin/homedeluxe2026/reports/export'
      );
      assert.equal(expRes.status, 200);
      await expRes.text();
    } finally {
      ClientProto.query = origQuery;
    }
    assert.equal(seenBeginSqls.length, 1, 'Export CSV debe usar exactamente 1 transacción');
    assert.match(seenBeginSqls[0], /REPEATABLE READ READ ONLY/i);

    // Verificar single-pass CTE y límites SQL en Server Components y APIs administrativas
    const reportsPageSrc = fs.readFileSync(
      path.join(ROOT, 'app/t/[slug]/(admin)/admin/reports/page.tsx'),
      'utf8'
    );
    assert.match(reportsPageSrc, /filtered_orders AS MATERIALIZED/);
    assert.equal(reportsPageSrc.includes('Promise.all('), false);

    const batchesRouteSrc = fs.readFileSync(
      path.join(ROOT, 'app/api/tenant/[slug]/inventory/batches/route.ts'),
      'utf8'
    );
    assert.match(batchesRouteSrc, /ORDER BY p\.name ASC LIMIT 100/);
    assert.match(batchesRouteSrc, /LIMIT 200/);

    const cxpPageSrc = fs.readFileSync(
      path.join(ROOT, 'app/t/[slug]/(admin)/admin/cxp/page.tsx'),
      'utf8'
    );
    assert.match(cxpPageSrc, /FROM .*\.cxp_suppliers[\s\S]*LIMIT 200/);
    assert.match(cxpPageSrc, /FROM .*\.products p[\s\S]*LIMIT 100/);

    const payrollPageSrc = fs.readFileSync(
      path.join(ROOT, 'app/t/[slug]/(admin)/admin/payroll/page.tsx'),
      'utf8'
    );
    assert.match(payrollPageSrc, /FROM .*\.pay_employees[\s\S]*LIMIT 500/);
    assert.match(payrollPageSrc, /FROM .*\.pay_runs[\s\S]*LIMIT 100/);

    const newQuoteSrc = fs.readFileSync(
      path.join(ROOT, 'app/t/[slug]/(admin)/admin/sales/quotes/new/page.tsx'),
      'utf8'
    );
    assert.match(newQuoteSrc, /FROM .*\.products[\s\S]*LIMIT 50/);

    const editQuoteSrc = fs.readFileSync(
      path.join(ROOT, 'app/t/[slug]/(admin)/admin/sales/quotes/[id]/edit/page.tsx'),
      'utf8'
    );
    assert.match(editQuoteSrc, /FROM .*\.products[\s\S]*LIMIT 50/);
  } finally {
    await pool
      .query(`DELETE FROM "tenant_homedeluxe2026".products WHERE sku LIKE $1`, [`${skuPrefix}%`])
      .catch(() => {});
  }
});

test('R2-24 (1): paridad horaria nocturna 2026-12-14T22:30:00-04:00 (02:30 UTC+1 día) en platos 86, lotes, anulación fiscal y reportes', async () => {
  const { pool } = await import('@/lib/db');
  const { formatIsoDateInTimeZone, getReportDateRange } = await import('@/lib/reports/date-range');

  // 1. Helpers TypeScript y funciones PG en timestamp nocturno 2026-12-14T22:30:00-04:00
  const nightDate = new Date('2026-12-14T22:30:00-04:00');
  assert.equal(nightDate.toISOString(), '2026-12-15T02:30:00.000Z');
  assert.equal(formatIsoDateInTimeZone(nightDate, 'America/Caracas'), '2026-12-14');

  const todayRange = getReportDateRange('today', undefined, undefined, 'America/Caracas', nightDate);
  assert.equal(todayRange.start.toISOString(), '2026-12-14T04:00:00.000Z');
  assert.equal(todayRange.end.toISOString(), '2026-12-15T03:59:59.999Z');

  const pgDateRes = await pool.query<{ local_date: string; bucket: string }>(
    `SELECT
       platform.fn_store_local_date('America/Caracas', '2026-12-15T02:30:00Z'::timestamptz)::text AS local_date,
       to_char(date_trunc('day', '2026-12-15T02:30:00Z'::timestamptz AT TIME ZONE 'America/Caracas'), 'DD/MM') AS bucket`
  );
  assert.equal(pgDateRes.rows[0]?.local_date, '2026-12-14');
  assert.equal(pgDateRes.rows[0]?.bucket, '14/12');

  // 2. Platos 86 (rpc_fs_toggle_86 vs consulta storefront/overlay) cuando sesión DB = UTC+14 y tienda = UTC-12 (>24h desfase garantizado)
  await runAdminRolledBack(async (client) => {
    await client.query(`SET LOCAL TIME ZONE 'Etc/GMT-14'`);
    const stRes = await client.query<{ id: string }>(
      `SELECT id FROM "tenant_shopmarket".stores WHERE is_active = true AND store_type <> 'WAREHOUSE_HUB' ORDER BY is_default DESC LIMIT 1`
    );
    const prodRes = await client.query<{ id: string }>(
      `SELECT id FROM "tenant_shopmarket".products WHERE is_active = true AND deleted_at IS NULL LIMIT 1`
    );
    const storeId = stRes.rows[0]?.id;
    const prodId = prodRes.rows[0]?.id;
    assert.ok(storeId && prodId);

    await client.query(`UPDATE "tenant_shopmarket".stores SET timezone = 'Etc/GMT+12' WHERE id = $1`, [
      storeId,
    ]);

    const toggleRes = await client.query<{ res: { service_date: string } }>(
      `SELECT platform.rpc_fs_toggle_86('tenant_shopmarket', $1, true, $2) AS res`,
      [prodId, storeId]
    );
    const expectedDate = (
      await client.query<{ d: string; utc_session: string }>(
        `SELECT platform.fn_store_local_date('Etc/GMT+12')::text AS d, CURRENT_DATE::text AS utc_session`
      )
    ).rows[0];

    assert.equal(toggleRes.rows[0].res.service_date, expectedDate.d);
    assert.notEqual(
      expectedDate.d,
      expectedDate.utc_session,
      'El día local de la tienda y CURRENT_DATE de sesión deben diferir para validar el edge case nocturno'
    );

    const overlayMatch = await client.query(
      `SELECT product_id FROM "tenant_shopmarket".fs_daily_86
       WHERE store_id = $1 AND service_date = platform.fn_store_local_date($2) AND is_86 = true`,
      [storeId, 'Etc/GMT+12']
    );
    assert.equal(
      overlayMatch.rows.some((r: { product_id: string }) => r.product_id === prodId),
      true
    );
  });

  // 3. Lotes FEFO/FIFO: un lote que vence HOY en hora local de tienda no debe bloquearse cuando CURRENT_DATE UTC ya pasó
  await runAdminRolledBack(async (client) => {
    await client.query(`SET LOCAL TIME ZONE 'Etc/GMT-14'`);
    const stRes = await client.query<{ id: string }>(
      `SELECT id FROM "tenant_garagechilling53".stores WHERE is_active = true LIMIT 1`
    );
    const prodRes = await client.query<{ id: string }>(
      `SELECT id FROM "tenant_garagechilling53".products WHERE deleted_at IS NULL LIMIT 1`
    );
    const storeId = stRes.rows[0]?.id;
    const prodId = prodRes.rows[0]?.id;
    assert.ok(storeId && prodId);

    await client.query(
      `UPDATE "tenant_garagechilling53".stores SET timezone = 'Etc/GMT+12' WHERE id = $1`,
      [storeId]
    );
    const dates = (
      await client.query<{ store_today: string; session_today: string }>(
        `SELECT platform.fn_store_local_date('Etc/GMT+12')::text AS store_today, CURRENT_DATE::text AS session_today`
      )
    ).rows[0];
    assert.ok(dates.store_today < dates.session_today);

    const insBatch = await client.query<{ id: string }>(
      `INSERT INTO "tenant_garagechilling53".inventory_batches (
         batch_number, store_id, product_id, origin_type, initial_quantity, current_quantity, expiration_date, status
       ) VALUES ('LOT-R224-TZ', $1, $2, 'MANUAL', 10, 10, $3::date, 'ACTIVE')
       RETURNING id`,
      [storeId, prodId, dates.store_today]
    );

    const batchRes = await client.query<{ id: string }>(
      `SELECT id FROM "tenant_garagechilling53".inventory_batches
       WHERE id = $1
         AND expiration_date >= platform.fn_store_local_date((SELECT timezone FROM "tenant_garagechilling53".stores WHERE id = $2 LIMIT 1))`,
      [insBatch.rows[0].id, storeId]
    );
    assert.equal(batchRes.rowCount, 1, 'Lote vigente en zona local no debe quedar vencido por UTC');
  });

  // 4. Facturación y anulación fiscal el mismo día local (vs rechazo del día local anterior)
  await runAdminRolledBack(async (client) => {
    await client.query(`SET LOCAL TIME ZONE 'Etc/GMT-14'`);
    const stRes = await client.query<{ id: string }>(
      `SELECT id FROM "tenant_homedeluxe2026".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
    );
    const staffRes = await client.query<{ id: string }>(
      `SELECT id FROM "tenant_homedeluxe2026".staff_profiles WHERE is_active = true LIMIT 1`
    );
    const storeId = stRes.rows[0]?.id;
    const staffId = staffRes.rows[0]?.id;
    assert.ok(storeId && staffId);

    await client.query(
      `UPDATE "tenant_homedeluxe2026".stores SET timezone = 'Etc/GMT+12' WHERE id = $1`,
      [storeId]
    );
    const dates = (
      await client.query<{ store_today: string; session_today: string }>(
        `SELECT platform.fn_store_local_date('Etc/GMT+12')::text AS store_today, CURRENT_DATE::text AS session_today`
      )
    ).rows[0];
    assert.ok(dates.store_today < dates.session_today);

    const issueRes = await client.query<{
      doc: { success: boolean; document: { id: string; issue_date: string } };
    }>(
      `SELECT platform.rpc_core_issue_document('tenant_homedeluxe2026', $1::jsonb, $2) AS doc`,
      [
        JSON.stringify({
          direction: 'SALE',
          document_type: 'INVOICE',
          store_id: storeId,
          party_name: 'Cliente R2-24 Nocturno',
          deduct_stock: false,
          lines: [{ description: 'Item Nocturno', quantity: 1, unit_price_primary: 50, is_exempt: true }],
        }),
        staffId,
      ]
    );
    const issued = issueRes.rows[0].doc.document;
    assert.equal(issued.issue_date, dates.store_today);

    const voidRes = await client.query<{ res: { success: boolean; document: { status: string } } }>(
      `SELECT platform.rpc_core_void_document('tenant_homedeluxe2026', $1, 'Prueba horario nocturno', $2) AS res`,
      [issued.id, staffId]
    );
    assert.equal(voidRes.rows[0].res.success, true);
    assert.equal(voidRes.rows[0].res.document.status, 'VOIDED');

    // Emitir factura con fecha de ayer en zona local y confirmar rechazo al anular
    const issueOldRes = await client.query<{ doc: { document: { id: string } } }>(
      `SELECT platform.rpc_core_issue_document('tenant_homedeluxe2026', $1::jsonb, $2) AS doc`,
      [
        JSON.stringify({
          direction: 'SALE',
          document_type: 'INVOICE',
          store_id: storeId,
          issue_date: '2020-01-01',
          party_name: 'Cliente Día Pasado',
          deduct_stock: false,
          lines: [{ description: 'Item Pasado', quantity: 1, unit_price_primary: 20, is_exempt: true }],
        }),
        staffId,
      ]
    );
    await assert.rejects(
      () =>
        client.query(
          `SELECT platform.rpc_core_void_document('tenant_homedeluxe2026', $1, 'Fuera de ventana', $2)`,
          [issueOldRes.rows[0].doc.document.id, staffId]
        ),
      /pertenece a una fecha anterior/i
    );
  });
});

test('R2-24 (2): comisiones reales (default_commission_percent + moneda secundaria), PATCH variantes sin price_primary, BCV <= 5 y chunking GitHub >25', async () => {
  const { pool } = await import('@/lib/db');
  const { PATCH: patchProduct } = await import('@/app/api/admin/[slug]/products/[id]/route');
  const { syncBcvRatesForTenants, BCV_SYNC_CONCURRENCY } = await import('@/lib/plugins/bcv-sync-server');
  const prChunksMod = await import(
    path.join(CP_ROOT, 'src/lib/github/pr-search-chunks.ts')
  );

  // 1. rpc_pay_import_sales_commissions con tasa 7.50%, rango [start, end+1) en zona tienda y conversión secundaria
  await runAdminRolledBack(async (client) => {
    const stRes = await client.query<{ id: string }>(
      `SELECT id FROM "tenant_homedeluxe2026".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
    );
    const storeId = stRes.rows[0]?.id;
    assert.ok(storeId);
    await client.query(`UPDATE "tenant_homedeluxe2026".stores SET timezone = 'America/Caracas' WHERE id = $1`, [
      storeId,
    ]);

    const repStaffRes = await client.query<{ id: string }>(
      `INSERT INTO "tenant_homedeluxe2026".staff_profiles (full_name, email, role, is_active, assigned_store_id)
       VALUES ('Vendedor Comision R224', 'rep-r224@marketos.test', 'SALES_REP', true, $1)
       RETURNING id`,
      [storeId]
    );
    const repStaffId = repStaffRes.rows[0].id;

    await client.query(
      `INSERT INTO "tenant_homedeluxe2026".sales_rep_profiles (staff_id, default_commission_percent, is_active)
       VALUES ($1, 7.50, true)`,
      [repStaffId]
    );

    const empRes = await client.query<{ id: string }>(
      `INSERT INTO "tenant_homedeluxe2026".pay_employees (
         staff_id, first_name, last_name, id_document, job_title, base_salary_primary, base_salary_secondary
       ) VALUES ($1, 'Ana', 'Comision', 'V-99922411', 'Vendedora', 100.00, 5240.00)
       RETURNING id`,
      [repStaffId]
    );
    const empId = empRes.rows[0].id;

    const perRes = await client.query<{ id: string }>(
      `INSERT INTO "tenant_homedeluxe2026".pay_periods (period_code, start_date, end_date, status)
       VALUES ('PER-R224-TEST', '2026-12-01', '2026-12-14', 'DRAFT')
       RETURNING id`
    );
    const periodId = perRes.rows[0].id;

    const runRes = await client.query<{ id: string }>(
      `INSERT INTO "tenant_homedeluxe2026".pay_runs (run_number, period_id, exchange_rate_snapshot, status)
       VALUES ('RUN-R224-TEST', $1, 52.4000, 'CALCULATED')
       RETURNING id`,
      [periodId]
    );
    const runId = runRes.rows[0].id;

    const lineRes = await client.query<{ id: string }>(
      `INSERT INTO "tenant_homedeluxe2026".pay_run_lines (
         run_id, employee_id, base_salary_primary, net_salary_primary, exchange_rate_snapshot, net_salary_secondary
       ) VALUES ($1, $2, 100.00, 100.00, 52.4000, 5240.00)
       RETURNING id`,
      [runId, empId]
    );
    const lineId = lineRes.rows[0].id;

    // Orden A dentro del rango Caracas (22:30 VET del 14/12 = 02:30 UTC del 15/12) + Orden B exactamente a las 00:00 VET del 15/12 (excluida)
    await client.query(
      `INSERT INTO "tenant_homedeluxe2026".orders (
         order_number, store_id, customer_name, customer_phone, status, delivery_type,
         subtotal_primary, discount_primary, total_primary, sales_rep_id, created_at
       ) VALUES
       ('ORD-R224-IN', $1, 'Cliente In', '04141112233', 'DELIVERED', 'PICKUP', 200.00, 0.00, 200.00, $2, '2026-12-14T22:30:00-04:00'::timestamptz),
       ('ORD-R224-OUT', $1, 'Cliente Out', '04141112244', 'DELIVERED', 'PICKUP', 1000.00, 0.00, 1000.00, $2, '2026-12-15T00:00:00-04:00'::timestamptz)`,
      [storeId, repStaffId]
    );

    const commRes = await client.query<{
      res: { success: boolean; imported_count: number; total_commissions_primary: number };
    }>(`SELECT platform.rpc_pay_import_sales_commissions('tenant_homedeluxe2026', $1, $2) AS res`, [
      runId,
      repStaffId,
    ]);
    assert.equal(commRes.rows[0].res.success, true);
    assert.equal(commRes.rows[0].res.imported_count, 1);
    assert.equal(Number(commRes.rows[0].res.total_commissions_primary), 15.0);

    const checkLine = await client.query<{
      commissions_primary: string;
      net_salary_primary: string;
      net_salary_secondary: string;
    }>(
      `SELECT commissions_primary, net_salary_primary, net_salary_secondary
       FROM "tenant_homedeluxe2026".pay_run_lines WHERE id = $1`,
      [lineId]
    );
    assert.equal(Number(checkLine.rows[0].commissions_primary), 15.0);
    assert.equal(Number(checkLine.rows[0].net_salary_primary), 115.0);
    assert.equal(Number(checkLine.rows[0].net_salary_secondary), 6026.0);

    const checkRun = await client.query<{
      total_commissions_primary: string;
      total_net_primary: string;
      total_net_secondary: string;
    }>(
      `SELECT total_commissions_primary, total_net_primary, total_net_secondary
       FROM "tenant_homedeluxe2026".pay_runs WHERE id = $1`,
      [runId]
    );
    assert.equal(Number(checkRun.rows[0].total_commissions_primary), 15.0);
    assert.equal(Number(checkRun.rows[0].total_net_primary), 115.0);
    assert.equal(Number(checkRun.rows[0].total_net_secondary), 6026.0);
  });

  // 2. PATCH /products/[id] con variants sin price_primary preserva price_primary de BD
  const cookie = await buildOwnerCookie('homedeluxe2026', 'tenant_homedeluxe2026');
  const tmpProd = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_homedeluxe2026".products (name, slug, sku, price_primary, current_stock, is_active)
     VALUES ('Producto Variantes R224', $1, $2, 20.00, 10, true)
     RETURNING id`,
    [`prod-var-r224-${Date.now()}`, `SKU-VAR-R224-${Date.now()}`]
  );
  const prodId = tmpProd.rows[0].id;
  try {
    const patchReq = new NextRequest(`http://localhost/api/admin/homedeluxe2026/products/${prodId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        variants: [
          { name: 'Talla M', price: 20, stock: 5 },
          { name: 'Talla XL', price: 25, stock: 5 },
        ],
      }),
    });
    const patchRes = await withNextRequestCookies(
      cookie,
      () => patchProduct(patchReq, { params: Promise.resolve({ slug: 'homedeluxe2026', id: prodId }) }),
      `/api/admin/homedeluxe2026/products/${prodId}`
    );
    assert.equal(patchRes.status, 200);

    const pCheck = await pool.query<{ price_primary: string }>(
      `SELECT price_primary FROM "tenant_homedeluxe2026".products WHERE id = $1`,
      [prodId]
    );
    assert.equal(Number(pCheck.rows[0]?.price_primary), 20.0);

    const vCheck = await pool.query<{ name: string; price_adjustment_primary: string }>(
      `SELECT name, price_adjustment_primary FROM "tenant_homedeluxe2026".product_variants
       WHERE product_id = $1 AND is_active = true ORDER BY price_adjustment_primary ASC`,
      [prodId]
    );
    assert.deepEqual(
      vCheck.rows.map((r) => [r.name, Number(r.price_adjustment_primary)]),
      [
        ['Talla M', 0],
        ['Talla XL', 5],
      ]
    );
  } finally {
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".products WHERE id = $1`, [prodId]).catch(() => {});
  }

  // 3. Cron BCV concurrencia acotada (BCV_SYNC_CONCURRENCY = 5)
  assert.equal(BCV_SYNC_CONCURRENCY, 5);
  const targets = Array.from({ length: 14 }, (_, idx) => ({
    id: `00000000-0000-0000-0000-${String(idx + 1).padStart(12, '0')}`,
    slug: `bcv-sim-${idx + 1}`,
    db_schema_name: `tenant_invalid_bcv_sim_${idx + 1}`,
  }));
  const batchRes = await syncBcvRatesForTenants(
    targets,
    { usdRate: 50.0, eurRate: 54.0, usdtRate: 51.0, source: 'Test', timestamp: new Date().toISOString() },
    '2026-12-14',
    5
  );
  assert.equal(batchRes.failedTenants.length, 14);
  const bcvSrc = fs.readFileSync(path.join(ROOT, 'lib/plugins/bcv-sync-server.ts'), 'utf8');
  assert.match(bcvSrc, /BCV_SYNC_CONCURRENCY\s*=\s*5/);

  // 4. Chunking de GitHub Search en Control Plane para >25 tenants y <= 256 chars por consulta
  const repos = Array.from({ length: 40 }, (_, i) => `marketos-org/tenant-store-${String(i + 1).padStart(2, '0')}`);
  const queries: string[] = prChunksMod.buildGithubPrSearchQueries(repos);
  assert.ok(queries.length >= 2, 'Debe generar múltiples chunks para 40 repositorios');
  for (const q of queries) {
    assert.ok(
      q.length <= prChunksMod.GITHUB_SEARCH_MAX_QUERY_LENGTH,
      `Query excede ${prChunksMod.GITHUB_SEARCH_MAX_QUERY_LENGTH} chars (${q.length})`
    );
  }
  const combined = queries.join(' ');
  for (const r of repos) {
    assert.equal(combined.includes(`repo:${r}`), true, `Falta repo ${r} en los chunks de búsqueda`);
  }
});
