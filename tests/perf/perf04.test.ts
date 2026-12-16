import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-perf04-test-key';

const ROOT = path.resolve(import.meta.dirname, '../..');

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

async function buildStaffCookieForShopmarket(): Promise<string> {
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
  return `${STAFF_SESSION_COOKIE}=${token}`;
}

function extractSql(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof (arg as { text?: unknown }).text === 'string') {
    return (arg as { text: string }).text;
  }
  return '';
}

test('PERF-04: GET /orders pagina y filtra en SQL más allá de la fila 100 y ?summary=1 evita LATERAL', async () => {
  const { pool } = await import('@/lib/db');
  const { GET: ordersGet } = await import('@/app/api/admin/[slug]/orders/route');
  const cookie = await buildStaffCookieForShopmarket();

  const storeRes = await pool.query<{ id: string }>(
    `SELECT id FROM "tenant_shopmarket".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
  );
  const storeId = storeRes.rows[0]?.id;
  assert.ok(storeId, 'Debe existir tienda activa en tenant_shopmarket');

  try {
    await pool.query(
      `INSERT INTO "tenant_shopmarket".orders (
         order_number, store_id, customer_name, customer_phone,
         status, delivery_type, total_primary, created_at
       )
       SELECT
         CASE WHEN g = 105 THEN 'ORD-PERF04-000150' ELSE 'ORD-PERF04-' || LPAD(g::text, 6, '0') END,
         $1::uuid,
         'Cliente PERF04',
         '04140000404',
         'CONFIRMED',
         'PICKUP',
         10.00,
         CASE WHEN g = 105 THEN now() - interval '5 years' ELSE now() - (g || ' hours')::interval END
       FROM generate_series(1, 105) AS g`,
      [storeId]
    );

    const reqTarget = new NextRequest(
      'http://localhost/api/admin/shopmarket/orders?q=ORD-PERF04-000150'
    );
    const resTarget = await withNextRequestCookies(
      cookie,
      () => ordersGet(reqTarget, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/orders'
    );
    assert.equal(resTarget.status, 200);
    const targetData = (await resTarget.json()) as {
      orders: Array<{ order_number: string }>;
      pagination: { total: number };
    };
    assert.equal(targetData.orders.length, 1);
    assert.equal(targetData.orders[0]?.order_number, 'ORD-PERF04-000150');

    const reqPage2 = new NextRequest(
      'http://localhost/api/admin/shopmarket/orders?q=ORD-PERF04-&page=2&limit=50'
    );
    const resPage2 = await withNextRequestCookies(
      cookie,
      () => ordersGet(reqPage2, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/orders'
    );
    assert.equal(resPage2.status, 200);
    const page2Data = (await resPage2.json()) as {
      orders: Array<{ order_number: string }>;
      pagination: { page: number; limit: number; total: number; totalPages: number };
    };
    assert.equal(page2Data.orders.length, 50);
    assert.equal(page2Data.pagination.page, 2);
    assert.ok(page2Data.pagination.total >= 105);
    assert.ok(page2Data.pagination.totalPages >= 3);

    const reqSummary = new NextRequest('http://localhost/api/admin/shopmarket/orders?summary=1');
    const resSummary = await withNextRequestCookies(
      cookie,
      () => ordersGet(reqSummary, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/orders'
    );
    assert.equal(resSummary.status, 200);
    const summaryData = (await resSummary.json()) as { pendingCount: number };
    assert.equal(typeof summaryData.pendingCount, 'number');

    const ordersSrc = fs.readFileSync(
      path.join(ROOT, 'app/api/admin/[slug]/orders/route.ts'),
      'utf8'
    );
    const summaryBranch = ordersSrc.slice(
      ordersSrc.indexOf("sp.get('summary') === '1'"),
      ordersSrc.indexOf("const q = (sp.get('q')")
    );
    assert.match(summaryBranch, /countPendingOrders/);
    assert.equal(summaryBranch.includes('LATERAL'), false);
  } finally {
    await pool
      .query(`DELETE FROM "tenant_shopmarket".orders WHERE order_number LIKE 'ORD-PERF04-%'`)
      .catch(() => {});
  }
});

test('PERF-04: GET /cxc/accounts emite 0 UPDATE y calcula OVERDUE al vuelo', async () => {
  const pgMod = await import('pg');
  const ClientProto = pgMod.default.Client.prototype as unknown as {
    query: (...args: unknown[]) => unknown;
  };
  const { pool } = await import('@/lib/db');
  const { GET: cxcGet } = await import('@/app/api/admin/[slug]/cxc/accounts/route');
  const cookie = await buildStaffCookieForShopmarket();

  let customerId = '';
  let accountId = '';

  const custIns = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".customers (name, phone)
     VALUES ('PERF04 Cliente CxC', '04149990404')
     ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`
  );
  customerId = custIns.rows[0].id;

  const accIns = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".cxc_accounts (
       account_number, customer_id, account_type, document_type,
       original_amount_usd, financed_amount_usd, balance_usd,
       original_amount_primary, financed_amount_primary, balance_primary,
       issue_date, due_date, status
     ) VALUES (
       'CXC-PERF04-TEST', $1::uuid, 'DIRECT_CREDIT', 'COMMERCIAL_NOTE',
       25.00, 25.00, 25.00,
       25.00, 25.00, 25.00,
       CURRENT_DATE - 10, CURRENT_DATE - 3, 'CURRENT'
     )
     RETURNING id`,
    [customerId]
  );
  accountId = accIns.rows[0].id;

  const sqlLog: string[] = [];
  const origQuery = ClientProto.query;
  ClientProto.query = function (...args: unknown[]) {
    const sql = extractSql(args[0]).trim();
    if (sql) sqlLog.push(sql);
    return origQuery.apply(this, args);
  };

  try {
    const req = new NextRequest(
      'http://localhost/api/admin/shopmarket/cxc/accounts?status=OVERDUE&search=CXC-PERF04-TEST'
    );
    const res = await withNextRequestCookies(
      cookie,
      () => cxcGet(req, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/cxc/accounts'
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      accounts: Array<{ id: string; status: string }>;
      kpis: { overdue_amount_primary: string | number };
    };

    const updateStmts = sqlLog.filter((s) => /^\s*UPDATE\b/i.test(s));
    assert.equal(
      updateStmts.length,
      0,
      `GET /cxc/accounts no debe emitir UPDATE, emitió:\n${updateStmts.join('\n')}`
    );

    const found = body.accounts.find((a) => a.id === accountId);
    assert.ok(found, 'Cuenta vencida temporal debe aparecer bajo filtro status=OVERDUE');
    assert.equal(found.status, 'OVERDUE');
    assert.ok(Number(body.kpis.overdue_amount_primary) >= 25);
  } finally {
    ClientProto.query = origQuery;
    if (accountId) {
      await pool
        .query(`DELETE FROM "tenant_shopmarket".cxc_accounts WHERE id = $1::uuid`, [accountId])
        .catch(() => {});
    }
    if (customerId) {
      await pool
        .query(`DELETE FROM "tenant_shopmarket".customers WHERE id = $1::uuid`, [customerId])
        .catch(() => {});
    }
  }
});

test('PERF-04: POS heartbeat aísla tag tenant-heartbeat y cron BCV tolera fallas por tenant usando America/Caracas', async () => {
  const { pool } = await import('@/lib/db');
  const { getTenantCacheInvalidationTags } = await import('@/lib/tenant');
  const { getCaracasIsoDate } = await import('@/lib/plugins/local-venezuela');
  const { syncBcvRatesForTenants } = await import('@/lib/plugins/bcv-sync-server');
  const { POST: heartbeatPost } = await import('@/app/api/pos/heartbeat/route');
  const cookie = await buildStaffCookieForShopmarket();

  // 1. Heartbeat isolation
  const hbTags = getTenantCacheInvalidationTags('shopmarket', 'heartbeat');
  assert.deepEqual(hbTags, ['tenant-heartbeat-shopmarket']);
  assert.equal(hbTags.includes('tenant-settings-shopmarket'), false);
  assert.equal(hbTags.includes('tenant-shopmarket'), false);

  const hbSrc = fs.readFileSync(path.join(ROOT, 'app/api/pos/heartbeat/route.ts'), 'utf8');
  assert.match(hbSrc, /invalidateTenantCache\(tenant\.slug,\s*'heartbeat'/);
  assert.equal(hbSrc.includes("'settings'"), false);

  const hbReq = new NextRequest('http://localhost/api/pos/heartbeat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenant_slug: 'shopmarket', register_id: 'REG-PERF04' }),
  });
  const hbRes = await withNextRequestCookies(
    cookie,
    () => heartbeatPost(hbReq),
    '/api/pos/heartbeat'
  );
  assert.equal(hbRes.status, 200);

  // 2. Caracas date & isolated BCV sync
  assert.equal(getCaracasIsoDate(new Date('2026-12-11T02:30:00.000Z')), '2026-12-10');
  const caracasToday = getCaracasIsoDate();

  const tenantRow = await pool.query<{ id: string; slug: string; db_schema_name: string }>(
    `SELECT id, slug, db_schema_name FROM platform.tenants WHERE slug = 'shopmarket' LIMIT 1`
  );
  const shopTenant = tenantRow.rows[0];
  assert.ok(shopTenant);

  const prevSettings = await pool.query<{ exchange_rate: string }>(
    `SELECT exchange_rate FROM "tenant_shopmarket".settings WHERE key = 'general' LIMIT 1`
  );
  const prevRateHistory = await pool.query(
    `SELECT * FROM "tenant_shopmarket".exchange_rate_history WHERE date_rate = $1 LIMIT 1`,
    [caracasToday]
  );

  try {
    const batch = await syncBcvRatesForTenants(
      [
        {
          id: '00000000-0000-0000-0000-000000000000',
          slug: 'tenant-roto-perf04',
          db_schema_name: 'tenant_no_existe_perf04',
        },
        shopTenant,
      ],
      {
        usdRate: 51.25,
        eurRate: 54.1,
        usdtRate: 52.0,
        source: 'PERF04 Test',
        timestamp: new Date().toISOString(),
      },
      caracasToday
    );

    assert.equal(
      batch.failedTenants.some((f) => f.slug === 'tenant-roto-perf04'),
      true,
      'Debe registrar el comercio con esquema inválido en failedTenants'
    );
    assert.equal(
      batch.updatedTenants.includes('shopmarket'),
      true,
      'La falla de un tenant no debe abortar la actualización de shopmarket'
    );

    const histCheck = await pool.query<{ rate_ves_usd: string }>(
      `SELECT rate_ves_usd FROM "tenant_shopmarket".exchange_rate_history WHERE date_rate = $1 LIMIT 1`,
      [caracasToday]
    );
    assert.equal(Number(histCheck.rows[0]?.rate_ves_usd), 51.25);
  } finally {
    if (prevSettings.rows[0]?.exchange_rate !== undefined) {
      await pool
        .query(`UPDATE "tenant_shopmarket".settings SET exchange_rate = $1 WHERE key = 'general'`, [
          prevSettings.rows[0].exchange_rate,
        ])
        .catch(() => {});
    }
    if ((prevRateHistory.rowCount || 0) > 0) {
      const r = prevRateHistory.rows[0];
      await pool
        .query(
          `UPDATE "tenant_shopmarket".exchange_rate_history
           SET rate_ves_usd = $2, rate_eur_usd = $3, rate_usdt = $4, source = $5
           WHERE date_rate = $1`,
          [caracasToday, r.rate_ves_usd, r.rate_eur_usd, r.rate_usdt, r.source]
        )
        .catch(() => {});
    } else {
      await pool
        .query(`DELETE FROM "tenant_shopmarket".exchange_rate_history WHERE date_rate = $1`, [
          caracasToday,
        ])
        .catch(() => {});
    }
  }
});

test('PERF-04: /reports/export streaming CSV, /inventory/alerts 1 query y /pos/products <= 2 queries', async () => {
  const pgMod = await import('pg');
  const ClientProto = pgMod.default.Client.prototype as unknown as {
    query: (...args: unknown[]) => unknown;
  };
  const { GET: exportGet } = await import('@/app/api/admin/[slug]/reports/export/route');
  const { GET: alertsGet } = await import('@/app/api/admin/[slug]/inventory/alerts/route');
  const { GET: posProductsGet } = await import('@/app/api/tenant/[slug]/pos/products/route');
  const cookie = await buildStaffCookieForShopmarket();

  // 1. Streaming CSV
  const expReq = new NextRequest('http://localhost/api/admin/shopmarket/reports/export?preset=30d');
  const expRes = await withNextRequestCookies(
    cookie,
    () => exportGet(expReq, { params: Promise.resolve({ slug: 'shopmarket' }) }),
    '/api/admin/shopmarket/reports/export'
  );
  assert.equal(expRes.status, 200);
  assert.match(expRes.headers.get('content-type') || '', /text\/csv/i);
  assert.match(expRes.headers.get('content-disposition') || '', /attachment;/i);
  assert.equal(expRes.headers.get('x-content-type-options'), 'nosniff');
  const csvBytes = new Uint8Array(await expRes.arrayBuffer());
  assert.equal(csvBytes[0], 0xef, 'El stream CSV debe iniciar con UTF-8 BOM (0xEF)');
  assert.equal(csvBytes[1], 0xbb);
  assert.equal(csvBytes[2], 0xbf);
  const csvText = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvBytes);
  assert.ok(csvText.startsWith('\uFEFFNumero de Orden;'), 'CSV debe iniciar con BOM y cabecera ;');

  const reportsSrc = fs.readFileSync(
    path.join(ROOT, 'app/t/[slug]/(admin)/admin/reports/page.tsx'),
    'utf8'
  );
  assert.equal(reportsSrc.includes('LIMIT 1000'), false);
  assert.equal(reportsSrc.includes('exportOrdersRes'), false);

  // 2. Spy SQL para /inventory/alerts (1 query) y /pos/products (<= 2 queries / 1 con skip_meta=1)
  const tenantSqls: string[] = [];
  let inTenantTx = false;
  const origQuery = ClientProto.query;
  ClientProto.query = function (...args: unknown[]) {
    const sql = extractSql(args[0]).trim();
    if (/^SET LOCAL search_path/i.test(sql)) {
      inTenantTx = true;
    } else if (/^(COMMIT|ROLLBACK)\b/i.test(sql)) {
      inTenantTx = false;
    } else if (inTenantTx && sql && !/^(BEGIN|SAVEPOINT|RELEASE SAVEPOINT)\b/i.test(sql)) {
      tenantSqls.push(sql);
    }
    return origQuery.apply(this, args);
  };

  try {
    tenantSqls.length = 0;
    const alertsReq = new NextRequest('http://localhost/api/admin/shopmarket/inventory/alerts');
    const alertsRes = await withNextRequestCookies(
      cookie,
      () => alertsGet(alertsReq, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/inventory/alerts'
    );
    assert.equal(alertsRes.status, 200);
    assert.equal(tenantSqls.length, 1, 'inventory/alerts debe ejecutar 1 sola query con COUNT(*) OVER()');
    assert.match(tenantSqls[0], /COUNT\(\*\)\s+OVER\(\)/i);

    tenantSqls.length = 0;
    const posReq = new NextRequest(
      'http://localhost/api/tenant/shopmarket/pos/products?page=1&limit=10'
    );
    const posRes = await withNextRequestCookies(
      cookie,
      () => posProductsGet(posReq, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/tenant/shopmarket/pos/products'
    );
    assert.equal(posRes.status, 200);
    const posBody = (await posRes.json()) as {
      pagination?: { page: number; limit: number; total: number };
      synced_at?: string;
    };
    assert.equal(posBody.pagination?.page, 1);
    assert.equal(posBody.pagination?.limit, 10);
    assert.ok(posBody.synced_at);
    assert.ok(tenantSqls.length <= 2, `pos/products ejecutó ${tenantSqls.length} SQLs (esperado <= 2)`);

    tenantSqls.length = 0;
    const posNextReq = new NextRequest(
      'http://localhost/api/tenant/shopmarket/pos/products?skip_meta=1&page=1&limit=10'
    );
    const posNextRes = await withNextRequestCookies(
      cookie,
      () => posProductsGet(posNextReq, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/tenant/shopmarket/pos/products'
    );
    assert.equal(posNextRes.status, 200);
    assert.equal(tenantSqls.length, 1, 'pos/products con skip_meta=1 debe ejecutar 1 sola SQL');

    const { GET: adminProductsGet } = await import('@/app/api/admin/[slug]/products/route');
    const prodReq = new NextRequest(
      'http://localhost/api/admin/shopmarket/products?page=1&limit=5'
    );
    const prodRes = await withNextRequestCookies(
      cookie,
      () => adminProductsGet(prodReq, { params: Promise.resolve({ slug: 'shopmarket' }) }),
      '/api/admin/shopmarket/products'
    );
    assert.equal(prodRes.status, 200);
    const prodBody = (await prodRes.json()) as {
      products: unknown[];
      pagination?: { page: number; limit: number; total: number; totalPages: number };
    };
    assert.ok(Array.isArray(prodBody.products));
    assert.ok(prodBody.products.length <= 5);
    assert.equal(prodBody.pagination?.page, 1);
    assert.equal(prodBody.pagination?.limit, 5);
  } finally {
    ClientProto.query = origQuery;
  }
});
