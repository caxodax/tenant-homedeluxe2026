import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r3-fase2-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

function extractSql(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof (arg as { text?: unknown }).text === 'string') {
    return (arg as { text: string }).text;
  }
  return '';
}

async function buildStaffCookieForShopmarket(): Promise<{ cookie: string; staffId: string }> {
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
     FROM "tenant_shopmarket".staff_profiles
     WHERE is_active = true AND role = 'OWNER'
     LIMIT 1`
  );
  const staff = res.rows[0];
  assert.ok(staff, 'Debe existir OWNER activo en tenant_shopmarket');

  const token = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: staff.id,
    email: staff.email,
    fullName: staff.full_name,
    role: staff.role,
    tenantSlug: 'shopmarket',
    schemaName: 'tenant_shopmarket',
    ver: Number(staff.token_version || 1),
  });
  return { cookie: `${STAFF_SESSION_COOKIE}=${token}`, staffId: staff.id };
}

test('R3-14: pg_trgm + 16 índices de 066 instalados, orders sin LATERAL previo y predicados sargables', async () => {
  const { pool } = await import('@/lib/db');
  const { GET: ordersGet } = await import('@/app/api/admin/[slug]/orders/route');
  const { cookie } = await buildStaffCookieForShopmarket();

  const extRes = await pool.query<{ extname: string }>(
    `SELECT extname FROM pg_extension WHERE extname = 'pg_trgm'`
  );
  assert.equal(extRes.rowCount, 1, 'La extensión pg_trgm debe estar instalada en PostgreSQL');

  const coreSuffixes = [
    'products_name_trgm',
    'products_sku_trgm',
    'products_barcode_trgm',
    'orders_number_trgm',
    'orders_cust_name_trgm',
    'orders_cust_phone_trgm',
    'payments_ref_trgm',
    'payments_method_trgm',
    'customers_name_trgm',
    'customers_phone_trgm',
    'customers_email_trgm',
    'customers_idnum_trgm',
    'st_created_desc',
  ];

  const idxRes = await pool.query<{ indexname: string }>(
    `SELECT indexname
     FROM pg_indexes
     WHERE schemaname = 'tenant_shopmarket'`
  );
  const idxNames = idxRes.rows.map((r) => r.indexname);
  for (const suffix of coreSuffixes) {
    assert.ok(
      idxNames.some((n) => n.endsWith(suffix)),
      `Falta índice *_${suffix} en tenant_shopmarket`
    );
  }

  const cxpSuffixes = ['cxp_bills_receipt', 'cxp_app_applied_at', 'cxp_comp_created_at'];
  const cxpIdxRes = await pool.query<{ indexname: string }>(
    `SELECT indexname
     FROM pg_indexes
     WHERE schemaname = 'tenant_homedeluxe2026'`
  );
  const cxpIdxNames = cxpIdxRes.rows.map((r) => r.indexname);
  for (const suffix of cxpSuffixes) {
    assert.ok(
      cxpIdxNames.some((n) => n.endsWith(suffix)),
      `Falta índice *_${suffix} en tenant_homedeluxe2026`
    );
  }

  // Verificar query real de /orders sin LATERAL pre-paginado y soporte payment_status + q
  const pgMod = await import('pg');
  const ClientProto = pgMod.Client.prototype as unknown as {
    query: (...args: unknown[]) => unknown;
  };
  const origQuery = ClientProto.query;
  const capturedSqls: string[] = [];
  ClientProto.query = function (...args: unknown[]) {
    const sql = extractSql(args[0]);
    if (sql) capturedSqls.push(sql);
    return origQuery.apply(this, args);
  };

  try {
    const req = new NextRequest(
      'http://localhost/api/admin/shopmarket/orders?q=ORD&payment_status=PAID&limit=10'
    );
    const res = await withNextRequestCookies(
      cookie,
      () => ordersGet(req, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/orders'
    );
    assert.equal(res.status, 200);
    const mainListSql = capturedSqls.find((s) => s.includes('paged_orders AS'));
    assert.ok(mainListSql, 'Debe usar CTE paged_orders para paginar antes de JOIN/LATERAL');
    const ctePart = mainListSql.split('paged_orders AS')[1].split('FROM paged_orders')[0];
    assert.equal(
      /\bLATERAL\b/i.test(ctePart),
      false,
      'paged_orders no debe contener LEFT JOIN LATERAL sobre el historial completo'
    );
  } finally {
    ClientProto.query = origQuery;
  }

  // Verificar ausencia de COALESCE(...,'') ILIKE y uso de rangos sargables en appointments
  for (const rel of [
    'app/api/admin/[slug]/products/route.ts',
    'app/api/tenant/[slug]/storefront/products/route.ts',
    'app/api/tenant/[slug]/pos/products/route.ts',
    'app/t/[slug]/(admin)/admin/customers/page.tsx',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/COALESCE\([^)]*\)\s*ILIKE/i.test(src), false, `${rel} no debe envolver ILIKE en COALESCE`);
  }

  const apptBookingsSrc = fs.readFileSync(
    path.join(ROOT, 'app/api/admin/[slug]/appointments/bookings/route.ts'),
    'utf8'
  );
  assert.match(apptBookingsSrc, /b\.starts_at >= \(\$\$\{values\.length\}::date::timestamp AT TIME ZONE/);
  assert.match(apptBookingsSrc, /b\.starts_at < \(\(\$\$\{values\.length\}::date \+ 1\)::timestamp AT TIME ZONE/);
});

test('R3-15: Storefront overlay cache, contingencia heartbeat/buffer, 0 refetch deps y cache-handler acotado', async () => {
  const { pool } = await import('@/lib/db');
  const {
    getCachedStorefrontOverlay,
    getCachedTenantShell,
    getTenantCacheInvalidationTags,
  } = await import('@/lib/tenant');
  const { GET: overlayGet } = await import('@/app/api/tenant/[slug]/storefront/overlay/route');

  // 1. Tag heartbeat aislado + bufferUnits en vivo sin invalidar settings
  assert.deepEqual(getTenantCacheInvalidationTags('shopmarket', 'heartbeat'), [
    'tenant-heartbeat-shopmarket',
  ]);

  const origTenant = await pool.query<{
    contingency_offline_mode: string | null;
    safety_buffer_units: number | null;
    last_pos_heartbeat_at: Date | null;
  }>(
    `SELECT contingency_offline_mode, safety_buffer_units, last_pos_heartbeat_at
     FROM platform.tenants WHERE slug = 'shopmarket' LIMIT 1`
  );
  const storeRes = await pool.query<{ id: string }>(
    `SELECT id FROM "tenant_shopmarket".stores WHERE is_active = true AND store_type <> 'WAREHOUSE_HUB' ORDER BY is_default DESC LIMIT 1`
  );
  const storeId = storeRes.rows[0]?.id;
  assert.ok(storeId);

  let tempOverlayProdId: string | null = null;
  try {
    const insProd = await pool.query<{ id: string }>(
      `INSERT INTO "tenant_shopmarket".products (name, slug, sku, price_primary, current_stock, is_active)
       VALUES ('Prod Overlay R315', 'prod-overlay-r315', 'SKU-OVERLAY-R315', 15.00, 10, true)
       RETURNING id`
    );
    tempOverlayProdId = insProd.rows[0].id;
    await pool.query(
      `INSERT INTO "tenant_shopmarket".inventory (store_id, product_id, variant_id, quantity, min_quantity)
       VALUES ($1::uuid, $2::uuid, NULL, 10, 2)`,
      [storeId, tempOverlayProdId]
    );

    await pool.query(
      `UPDATE platform.tenants
       SET contingency_offline_mode = 'safety_buffer',
           safety_buffer_units = 3,
           last_pos_heartbeat_at = now() - interval '30 minutes'
       WHERE slug = 'shopmarket'`
    );
    const liveShell = await getCachedTenantShell('shopmarket');
    assert.ok(liveShell);
    assert.equal(liveShell.inContingency, true, 'Heartbeat vencido + safety_buffer debe activar contingencia');
    assert.equal(liveShell.bufferUnits, 3);

    const bufferedOverlay = await getCachedStorefrontOverlay(
      'shopmarket',
      'tenant_shopmarket',
      storeId,
      null,
      liveShell.bufferUnits
    );
    assert.equal(bufferedOverlay.buffer_units, 3);
    assert.equal(bufferedOverlay.stock_by_product[tempOverlayProdId], 7);

    // Store UUID inválido nunca debe usarse como canonical store_id (evita cache-key DoS)
    const dosReq = new NextRequest(
      'http://localhost/api/tenant/shopmarket/storefront/overlay?store_id=00000000-0000-0000-0000-000000000099'
    );
    const dosRes = await overlayGet(dosReq, { params: Promise.resolve({ slug: 'shopmarket' }) });
    assert.equal(dosRes.status, 200);
    const dosBody = (await dosRes.json()) as { store_id: string | null; buffer_units: number };
    assert.notEqual(dosBody.store_id, '00000000-0000-0000-0000-000000000099');
    assert.equal(dosBody.buffer_units, 3);
  } finally {
    if (tempOverlayProdId) {
      await pool.query(`DELETE FROM "tenant_shopmarket".inventory WHERE product_id = $1::uuid`, [tempOverlayProdId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".products WHERE id = $1::uuid`, [tempOverlayProdId]).catch(() => {});
    }
    const prev = origTenant.rows[0];
    await pool.query(
      `UPDATE platform.tenants
       SET contingency_offline_mode = $1,
           safety_buffer_units = $2,
           last_pos_heartbeat_at = $3
       WHERE slug = 'shopmarket'`,
      [prev.contingency_offline_mode, prev.safety_buffer_units, prev.last_pos_heartbeat_at]
    );
  }

  // 2. Storefront catalog: basePriceByProduct / stores fuera de deps de overlay
  const catalogSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/components/storefront-catalog.tsx'),
    'utf8'
  );
  const overlayEffectSlice = catalogSrc.slice(
    catalogSrc.indexOf('fetch(`/api/tenant/${slug}/storefront/overlay'),
    catalogSrc.indexOf('const activeStoreOverlay')
  );
  assert.equal(overlayEffectSlice.includes('basePriceByProduct]'), false);
  assert.equal(/\],\s*\[slug,\s*stores\b/.test(overlayEffectSlice), false);
  assert.match(overlayEffectSlice, /\[slug,\s*isMultiStore,\s*shouldFetchOverlay,\s*selectedStoreId,\s*syncStoreOverlay\]/);

  // 3. Invalidación post-commit: 'catalog' en categorías globales y 'overlay' aislado por sede en stock/ventas
  for (const rel of [
    'app/api/admin/[slug]/categories/route.ts',
    'app/api/admin/[slug]/categories/[catId]/route.ts',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /invalidateTenantCache\(slug,\s*'catalog'\)/, `${rel} debe invalidar catalog post-commit`);
  }
  for (const rel of [
    'app/api/tenant/[slug]/transfers/route.ts',
    'app/api/admin/[slug]/cxp/receipts/route.ts',
    'app/api/admin/[slug]/cxp/receipts/[id]/confirm/route.ts',
    'app/api/admin/[slug]/sales/quotes/[id]/convert/route.ts',
    'app/api/tenant/[slug]/food-service/tables/[id]/order/route.ts',
    'app/api/tenant/[slug]/fiscal/documents/route.ts',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(
      src,
      /invalidateTenantCache\(slug,\s*'overlay',\s*'immediate',/,
      `${rel} debe invalidar overlay por sede post-commit`
    );
  }

  // 4. cache-handler.mjs acotado y sin resurrección zombi
  const mod = await import(path.join(ROOT, 'cache-handler.mjs'));
  const RedisCacheHandler = mod.default as new (ctx: Record<string, unknown>) => {
    memory: { entries: Map<string, unknown>; tagVersions: Map<string, number>; tagStale: Map<string, string> };
    set: (k: string, v: unknown, ctx?: Record<string, unknown>) => Promise<void>;
    get: (k: string) => Promise<unknown>;
    revalidateTag: (tags: string | string[], durations?: { expire?: number }) => Promise<void>;
  };

  const uniquePrefix = `test-r3-15-${crypto.randomUUID()}:`;
  const handler = new RedisCacheHandler({
    redisUrl: '',
    prefix: uniquePrefix,
    maxMemoryEntries: 10,
    maxTagVersions: 3,
  });

  await handler.set('k-zombi', { kind: 'FETCH', data: { ok: true }, tags: ['tag-z'] }, { tags: ['tag-z'] });
  await handler.revalidateTag('tag-z', { expire: 0 });
  // Presionar LRU de tagVersions por encima de maxTagVersions = 3
  for (let i = 0; i < 6; i += 1) {
    await handler.revalidateTag(`tag-extra-${i}`, { expire: 0 });
    await handler.revalidateTag(`tag-stale-${i}`, { expire: 60 });
  }
  assert.ok(handler.memory.tagVersions.size <= 3, `tagVersions excedió maxTagVersions: ${handler.memory.tagVersions.size}`);
  assert.ok(handler.memory.tagStale.size <= 3, `tagStale excedió maxTagVersions: ${handler.memory.tagStale.size}`);
  const resurrected = await handler.get('k-zombi');
  assert.equal(resurrected, null, 'Una entrada invalidada inmediatamente no debe resucitar al rotar tagVersions LRU');
});

test('R3-16: Paridad Dashboard vs nav-badges, POS delta transaction_timestamp(), withTenantDb 1-roundtrip, TX y UNNEST', async () => {
  const { pool, withTenantDb } = await import('@/lib/db');
  const { getAdminDashboardSnapshot } = await import('@/lib/admin/dashboard-snapshot');
  const { fetchAdminNavBadges } = await import('@/lib/admin/nav-badges');
  const { GET: posProductsGet } = await import('@/app/api/tenant/[slug]/pos/products/route');
  const { cookie, staffId } = await buildStaffCookieForShopmarket();

  // 1. Paridad pendingOrders y lowStock con PREORDER_PENDING_REVIEW + variante inactiva
  const storeRes = await pool.query<{ id: string }>(
    `SELECT id FROM "tenant_shopmarket".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
  );
  const storeId = storeRes.rows[0].id;
  let preorderId: string | null = null;
  let tempProductId: string | null = null;
  let tempVariantId: string | null = null;
  let tempScopeProdId: string | null = null;
  let tempOtherStoreId: string | null = null;

  try {
    const ordIns = await pool.query<{ id: string }>(
      `INSERT INTO "tenant_shopmarket".orders (
         order_number, store_id, customer_name, customer_phone, status, delivery_type, total_primary
       ) VALUES ('ORD-PRE-R316', $1::uuid, 'Preorder Test', '04141234567', 'PREORDER_PENDING_REVIEW', 'PICKUP', 12.00)
       RETURNING id`,
      [storeId]
    );
    preorderId = ordIns.rows[0].id;

    const prodIns = await pool.query<{ id: string }>(
      `INSERT INTO "tenant_shopmarket".products (
         name, slug, sku, price_primary, current_stock, min_stock_alert, is_active, track_inventory
       ) VALUES ('Prod Var Inactiva R316', 'prod-var-inactiva-r316', 'SKU-R316-VAR', 5.00, 0, 5, true, true)
       RETURNING id`
    );
    tempProductId = prodIns.rows[0].id;

    const varIns = await pool.query<{ id: string }>(
      `INSERT INTO "tenant_shopmarket".product_variants (
         product_id, sku, name, attributes, price_adjustment_primary, current_stock, is_active
       ) VALUES ($1::uuid, 'VAR-R316-OFF', 'Inactiva', '{}'::jsonb, 0, 0, false)
       RETURNING id`,
      [tempProductId]
    );
    tempVariantId = varIns.rows[0].id;

    await pool.query(
      `INSERT INTO "tenant_shopmarket".inventory (store_id, product_id, variant_id, quantity, min_quantity)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 0, 10)`,
      [storeId, tempProductId, tempVariantId]
    );

    const [snapshot, badges] = await Promise.all([
      getAdminDashboardSnapshot('tenant_shopmarket', null, [], true),
      withTenantDb('tenant_shopmarket', null, (client) =>
        fetchAdminNavBadges(client, {
          canOrders: true,
          canInventory: true,
          canKds: false,
          canDelivery: false,
          storeIds: null,
        })
      ),
    ]);

    assert.equal(snapshot.metrics.pendingOrders, badges.pendingOrders);
    assert.equal(snapshot.metrics.lowStock, badges.lowStockCount);
    assert.ok(snapshot.metrics.pendingOrders >= 1);

    // 2. withTenantDb 1-roundtrip UUID inline + SET LOCAL search_path primero
    const pgMod = await import('pg');
    const ClientProto = pgMod.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
    const origQuery = ClientProto.query;
    const dbSqls: string[] = [];
    ClientProto.query = function (...args: unknown[]) {
      const sql = extractSql(args[0]);
      if (sql) dbSqls.push(sql.trim());
      return origQuery.apply(this, args);
    };

    try {
      await withTenantDb('tenant_shopmarket', staffId, async (client) => {
        const res = await client.query<{ uid: string }>(
          `SELECT current_setting('app.current_user_id', true) AS uid`
        );
        assert.equal(res.rows[0].uid, staffId);
      });
      const setupQuery = dbSqls.find((s) => s.startsWith('SET LOCAL search_path'));
      assert.ok(setupQuery, 'setupSql debe iniciar con SET LOCAL search_path');
      assert.match(setupQuery, /SET LOCAL "app\.current_user_id" = '/);
      assert.equal(
        dbSqls.some((s) => s.includes("set_config('app.current_user_id'")),
        false,
        'UUID válido no debe disparar roundtrip separado con set_config'
      );
    } finally {
      ClientProto.query = origQuery;
    }

    // 3. POS delta sync: 1 SQL con skip_meta=1, synced_at microsegundos desde transaction_timestamp() y store_product_scopes
    const baselineReq = new NextRequest(
      `http://localhost/api/tenant/shopmarket/pos/products?store_id=${storeId}&limit=10&skip_meta=1`
    );
    const baselineRes = await withNextRequestCookies(
      cookie,
      () => posProductsGet(baselineReq, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/tenant/shopmarket/pos/products'
    );
    assert.equal(baselineRes.status, 200);
    const baselineBody = (await baselineRes.json()) as { synced_at: string };
    assert.match(
      baselineBody.synced_at,
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/,
      `synced_at debe incluir 6 dígitos de microsegundos de PG: ${baselineBody.synced_at}`
    );

    const otherStoreIns = await pool.query<{ id: string }>(
      `INSERT INTO "tenant_shopmarket".stores (name, code, address, is_active)
       VALUES ('Sucursal Scope R316', 'R316-SCOPE', 'Av R316', true) RETURNING id`
    );
    tempOtherStoreId = otherStoreIns.rows[0].id;
    const scopedProdIns = await pool.query<{ id: string }>(
      `INSERT INTO "tenant_shopmarket".products (name, slug, sku, price_primary, is_active)
       VALUES ('Prod Scope R316', 'prod-scope-r316', 'SKU-SCOPE-R316', 9.00, true) RETURNING id`
    );
    tempScopeProdId = scopedProdIns.rows[0].id;
    await pool.query(
      `INSERT INTO "tenant_shopmarket".store_product_scopes (store_id, product_id)
       VALUES ($1::uuid, $2::uuid)`,
      [tempOtherStoreId, tempScopeProdId]
    );

    const deltaReq = new NextRequest(
      `http://localhost/api/tenant/shopmarket/pos/products?store_id=${storeId}&limit=50&page=1&skip_meta=1&updated_since=${encodeURIComponent(baselineBody.synced_at)}`
    );
    const deltaRes = await withNextRequestCookies(
      cookie,
      () => posProductsGet(deltaReq, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/tenant/shopmarket/pos/products'
    );
    assert.equal(deltaRes.status, 200);
    const deltaBody = (await deltaRes.json()) as { removed_ids?: string[] };
    assert.ok(
      Array.isArray(deltaBody.removed_ids) && deltaBody.removed_ids.includes(tempScopeProdId),
      'Cambio de store_product_scopes excluyendo esta tienda debe reportarse en removed_ids del delta sync'
    );
  } finally {
    if (preorderId) {
      await pool.query(`DELETE FROM "tenant_shopmarket".orders WHERE id = $1::uuid`, [preorderId]).catch(() => {});
    }
    if (tempProductId) {
      await pool.query(`DELETE FROM "tenant_shopmarket".inventory WHERE product_id = $1::uuid`, [tempProductId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".product_variants WHERE product_id = $1::uuid`, [tempProductId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".products WHERE id = $1::uuid`, [tempProductId]).catch(() => {});
    }
    if (tempScopeProdId) {
      await pool.query(`DELETE FROM "tenant_shopmarket".store_product_scopes WHERE product_id = $1::uuid`, [tempScopeProdId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".products WHERE id = $1::uuid`, [tempScopeProdId]).catch(() => {});
    }
    if (tempOtherStoreId) {
      await pool.query(`DELETE FROM "tenant_shopmarket".stores WHERE id = $1::uuid`, [tempOtherStoreId]).catch(() => {});
    }
  }

  // 4. Contratos TX única / SAVEPOINT / UNNEST
  const actionsSrc = fs.readFileSync(
    path.join(ROOT, 'app/api/tenant/[slug]/food-service/tables/[id]/actions/route.ts'),
    'utf8'
  );
  assert.equal((actionsSrc.match(/\bwithTenantDb\(/g) || []).length, 1);

  const orderIdSrc = fs.readFileSync(
    path.join(ROOT, 'app/api/admin/[slug]/orders/[id]/route.ts'),
    'utf8'
  );
  assert.match(orderIdSrc, /SAVEPOINT sp_sync_plugins/);
  assert.match(orderIdSrc, /syncPluginsOnOrderProgression\(\s*client,\s*ctx\.activePlugins/);

  const settingsApiSrc = fs.readFileSync(
    path.join(ROOT, 'app/api/admin/[slug]/settings/route.ts'),
    'utf8'
  );
  const settingsGetSlice = settingsApiSrc.slice(
    settingsApiSrc.indexOf('export async function GET'),
    settingsApiSrc.indexOf('export async function PATCH')
  );
  assert.equal(settingsGetSlice.includes('FROM platform.tenant_plugins'), false);

  const cxpReceiptsSrc = fs.readFileSync(
    path.join(ROOT, 'app/api/admin/[slug]/cxp/receipts/route.ts'),
    'utf8'
  );
  assert.match(cxpReceiptsSrc, /FROM UNNEST\(/);

  const prodPatchSrc = fs.readFileSync(
    path.join(ROOT, 'app/api/admin/[slug]/products/[id]/route.ts'),
    'utf8'
  );
  assert.match(prodPatchSrc, /insertProductGroupsBatch/);
  assert.match(prodPatchSrc, /insertRecipeItemsBatch/);
  assert.match(prodPatchSrc, /UPDATE products SET updated_at = now\(\) WHERE id = \$1/);
});

test('R3-17: sw.js Cache-First /_next/static/* + warm concurrencia 6, <Image> Storefront y 0 fetches redundantes', async () => {
  const swPath = path.join(ROOT, 'public/sw.js');
  execFileSync('node', ['--check', swPath], { encoding: 'utf8' });
  const swCode = fs.readFileSync(swPath, 'utf8');

  const listeners: Record<string, (e: unknown) => void> = {};
  const staticMap = new Map<string, unknown>();
  staticMap.set(
    'https://demo.marketos.app/_next/static/chunks/cached-chunk.js',
    { status: 200, type: 'basic', clone: () => ({ status: 200, type: 'basic' }) }
  );

  let activeFetchCount = 0;
  let maxConcurrentFetches = 0;
  const fetchedUrls: string[] = [];

  class MockAbortController {
    signal = { aborted: false };
    abort() {
      this.signal.aborted = true;
    }
  }

  vm.runInNewContext(swCode, {
    self: {
      location: { origin: 'https://demo.marketos.app' },
      addEventListener: (ev: string, fn: (e: unknown) => void) => {
        listeners[ev] = fn;
      },
      clients: { claim: async () => {}, matchAll: async () => [] },
      skipWaiting: async () => {},
    },
    caches: {
      open: async () => ({
        match: async (req: string | { url: string }) => {
          const k = typeof req === 'string' ? req : req.url;
          return staticMap.get(k);
        },
        put: async (req: string | { url: string }, res: unknown) => {
          const k = typeof req === 'string' ? req : req.url;
          staticMap.set(k, res);
        },
        keys: async () => Array.from(staticMap.keys()),
        delete: async (k: string) => staticMap.delete(k),
      }),
      keys: async () => ['marketos-static-v3'],
      delete: async () => true,
    },
    fetch: async (input: string | { url: string }) => {
      const urlStr = typeof input === 'string' ? input : input.url;
      fetchedUrls.push(urlStr);
      activeFetchCount += 1;
      maxConcurrentFetches = Math.max(maxConcurrentFetches, activeFetchCount);
      await new Promise((r) => setTimeout(r, 10));
      activeFetchCount -= 1;
      return { status: 200, type: 'basic', clone: () => ({ status: 200, type: 'basic' }) };
    },
    AbortController: MockAbortController,
    URL,
    Request,
    Response,
    Headers,
    Promise,
    Set,
    Array,
    Math,
  });

  // 1. Hit Cache-First en /_next/static/* = 0 fetch de red
  const waitHits: Promise<unknown>[] = [];
  let hitRespond: Promise<unknown> | null = null;
  listeners.fetch({
    request: {
      method: 'GET',
      url: 'https://demo.marketos.app/_next/static/chunks/cached-chunk.js',
      mode: 'no-cors',
      headers: new Headers(),
    },
    waitUntil: (p: Promise<unknown>) => waitHits.push(p),
    respondWith: (p: Promise<unknown>) => {
      hitRespond = p;
    },
  });
  assert.ok(hitRespond);
  await hitRespond;
  await Promise.all(waitHits);
  assert.equal(fetchedUrls.length, 0, 'Cache HIT en /_next/static/* no debe disparar fetch de red');

  // 2. WARM_POS_SHELL concurrencia <= 6 y paralela (> 1 en vuelo)
  const assets = Array.from(
    { length: 12 },
    (_, i) => `https://demo.marketos.app/_next/static/chunks/warm-${i}.js`
  );
  const warmPromises: Promise<unknown>[] = [];
  let warmReply: unknown = null;
  listeners.message({
    data: { type: 'WARM_POS_SHELL', shellUrl: '/t/shopmarket/pos', assets },
    ports: [{ postMessage: (msg: unknown) => { warmReply = msg; } }],
    waitUntil: (p: Promise<unknown>) => warmPromises.push(p),
  });
  await Promise.all(warmPromises);
  assert.equal((warmReply as { ok?: unknown } | null)?.ok, true);
  assert.ok(maxConcurrentFetches >= 2 && maxConcurrentFetches <= 6, `Concurrencia real observada: ${maxConcurrentFetches}`);

  // 3. Storefront <Image> sin unoptimized y componentes sin fetches redundantes
  const nextCfg = fs.readFileSync(path.join(ROOT, 'next.config.ts'), 'utf8');
  assert.equal(nextCfg.includes('unoptimized: true'), false);

  for (const rel of [
    'app/t/[slug]/(storefront)/components/storefront-catalog.tsx',
    'app/t/[slug]/(storefront)/components/storefront-header.tsx',
    'app/t/[slug]/(storefront)/cart/cart-view.tsx',
    'app/t/[slug]/(storefront)/layout.tsx',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /from 'next\/image'/);
    assert.equal(/<img\b/.test(src), false, `${rel} no debe conservar tags <img>`);
  }

  const catalogSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(storefront)/components/storefront-catalog.tsx'),
    'utf8'
  );
  assert.match(catalogSrc, /fetchPriority="high"/);
  assert.match(catalogSrc, /\bpriority\b/);

  const paymentModalSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/cxp/modals/payment-modal.tsx'),
    'utf8'
  );
  assert.match(paymentModalSrc, /if \(withholdingConcepts !== undefined\) return;/);

  const discountsSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/settings/discounts-tab.tsx'),
    'utf8'
  );
  assert.match(discountsSrc, /if \(initialDiscounts\) return;/);

  const fsPageSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/food-service/page.tsx'),
    'utf8'
  );
  assert.equal(fsPageSrc.includes('limit=500'), false);

  const fs86Src = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/food-service/food-service-86-tab.tsx'),
    'utf8'
  );
  assert.match(fs86Src, /limit:\s*'48'/);
  assert.match(fs86Src, /busyProductIds\.has\(/);
});
