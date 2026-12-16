import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { NextRequest } from 'next/server';

const MASTER_DB_URL =
  process.env.DATABASE_URL || 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.DATABASE_URL ??= MASTER_DB_URL;
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r412-14-fase2-key';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const SCHEMA_SHOP = 'tenant_shopmarket';
const SLUG_SHOP = 'shopmarket';

function readApp(rel: string): string {
  return fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
}

function collectFilesRecursive(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(full, exts));
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

async function buildOwnerCookieForShopmarket(
  slug = SLUG_SHOP,
  schema = SCHEMA_SHOP
): Promise<{ cookie: string; staffId: string }> {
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
  return { cookie: `${STAFF_SESSION_COOKIE}=${token}`, staffId: staff.id };
}

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('R4-12 SQL 069: columnas denormalizadas, trigger INSERT/UPDATE/DELETE, EXPLAIN índices, close_shift y ACLs', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    // 1. Verificar columnas latest_payment_* en orders e índices clave en tenant_shopmarket
    const colsRes = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'orders' AND column_name LIKE 'latest_payment_%'
       ORDER BY column_name ASC`,
      [SCHEMA_SHOP]
    );
    assert.deepEqual(
      colsRes.rows.map((r) => r.column_name),
      [
        'latest_payment_method',
        'latest_payment_proof_url',
        'latest_payment_reference',
        'latest_payment_status',
      ]
    );

    const idxRes = await client.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = $1`,
      [SCHEMA_SHOP]
    );
    const idxNames = Array.from(new Set(idxRes.rows.map((r) => r.indexname)));
    assert.ok(
      idxNames.some((n) => n.includes('ord_st_lpay_crt')) &&
        idxNames.some((n) => n.includes('orders_store_date')),
      'Deben existir índices orders(store_id, latest_payment_status, created_at) y orders(store_id, created_at)'
    );
    assert.ok(
      idxNames.some((n) => n.includes('pay_order_crt_id')) &&
        idxNames.some((n) => n.includes('orders_shift_id')),
      'Deben existir índices payments(order_id, created_at, id) y orders(shift_id)'
    );
    assert.ok(
      idxNames.some((n) => n.includes('prod_upd_desc')),
      'Debe existir índice products(updated_at DESC)'
    );
    assert.ok(
      idxNames.some((n) => n.includes('trgm')),
      'Deben existir índices pg_trgm de 069'
    );

    // 2. EXPLAIN con enable_seqscan = off para confirmar uso de índices
    await client.query('BEGIN');
    await client.query('SET LOCAL enable_seqscan = off');
    const expOrders = await client.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (COSTS OFF) SELECT id FROM "${SCHEMA_SHOP}".orders WHERE store_id = gen_random_uuid() ORDER BY created_at DESC LIMIT 25`
    );
    assert.match(
      expOrders.rows.map((r) => r['QUERY PLAN']).join('\n'),
      /Index\s+(Only\s+)?Scan|Bitmap/i
    );
    const expProducts = await client.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (COSTS OFF) SELECT id FROM "${SCHEMA_SHOP}".products WHERE updated_at >= now() - interval '1 day' ORDER BY updated_at ASC, id ASC LIMIT 25`
    );
    assert.match(
      expProducts.rows.map((r) => r['QUERY PLAN']).join('\n'),
      /Index\s+(Only\s+)?Scan|Bitmap/i
    );
    const expDocs = await client.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (COSTS OFF) SELECT id FROM "${SCHEMA_SHOP}".commercial_documents WHERE party_name ILIKE '%marketos%' LIMIT 25`
    );
    assert.match(
      expDocs.rows.map((r) => r['QUERY PLAN']).join('\n'),
      /Index\s+(Only\s+)?Scan|Bitmap/i
    );

    // 3. Trigger trg_payments_sync_order_latest en INSERT / UPDATE / DELETE dentro de TX rolled-back
    const stRes = await client.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA_SHOP}".stores WHERE is_active = true LIMIT 1`
    );
    const spRes = await client.query<{ id: string }>(
      `SELECT id FROM "${SCHEMA_SHOP}".staff_profiles WHERE is_active = true LIMIT 1`
    );
    const storeId = stRes.rows[0].id;
    const staffId = spRes.rows[0].id;

    const ordIns = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".orders
         (order_number, store_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary)
       VALUES ($1, $2, 'Cliente Trigger', '04141234567', 'CREATED', 'PICKUP', 25.00, 25.00)
       RETURNING id`,
      [`TRG-R412-${Date.now()}`, storeId]
    );
    const orderId = ordIns.rows[0].id;

    const pay1 = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".payments
         (order_id, method, amount, currency, status, reference_number, created_at)
       VALUES ($1, 'PAGO_MOVIL', 25.00, 'USD', 'PENDING', 'REF-001', now() - interval '10 seconds')
       RETURNING id`,
      [orderId]
    );
    let oRow = await client.query(
      `SELECT latest_payment_method, latest_payment_status, latest_payment_reference
       FROM "${SCHEMA_SHOP}".orders WHERE id = $1`,
      [orderId]
    );
    assert.equal(oRow.rows[0].latest_payment_method, 'PAGO_MOVIL');
    assert.equal(oRow.rows[0].latest_payment_status, 'PENDING');
    assert.equal(oRow.rows[0].latest_payment_reference, 'REF-001');

    await client.query(
      `UPDATE "${SCHEMA_SHOP}".payments SET status = 'VERIFIED' WHERE id = $1`,
      [pay1.rows[0].id]
    );
    oRow = await client.query(
      `SELECT latest_payment_status FROM "${SCHEMA_SHOP}".orders WHERE id = $1`,
      [orderId]
    );
    assert.equal(oRow.rows[0].latest_payment_status, 'VERIFIED');

    const pay2 = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".payments
         (order_id, method, amount, currency, status, reference_number, proof_image_url, created_at)
       VALUES ($1, 'ZELLE', 25.00, 'USD', 'PENDING', 'REF-002', 'tenants/shopmarket/proofs/test.jpg', now())
       RETURNING id`,
      [orderId]
    );
    oRow = await client.query(
      `SELECT latest_payment_method, latest_payment_status, latest_payment_reference, latest_payment_proof_url
       FROM "${SCHEMA_SHOP}".orders WHERE id = $1`,
      [orderId]
    );
    assert.equal(oRow.rows[0].latest_payment_method, 'ZELLE');
    assert.equal(oRow.rows[0].latest_payment_reference, 'REF-002');
    assert.equal(oRow.rows[0].latest_payment_proof_url, 'tenants/shopmarket/proofs/test.jpg');

    // Al borrar el pago más reciente debe revertir al anterior; al borrar todos vuelve a NULL
    await client.query(`DELETE FROM "${SCHEMA_SHOP}".payments WHERE id = $1`, [pay2.rows[0].id]);
    oRow = await client.query(
      `SELECT latest_payment_method, latest_payment_status, latest_payment_reference, latest_payment_proof_url
       FROM "${SCHEMA_SHOP}".orders WHERE id = $1`,
      [orderId]
    );
    assert.equal(oRow.rows[0].latest_payment_method, 'PAGO_MOVIL');
    assert.equal(oRow.rows[0].latest_payment_status, 'VERIFIED');
    assert.equal(oRow.rows[0].latest_payment_proof_url, null);

    await client.query(`DELETE FROM "${SCHEMA_SHOP}".payments WHERE id = $1`, [pay1.rows[0].id]);
    oRow = await client.query(
      `SELECT latest_payment_method, latest_payment_status FROM "${SCHEMA_SHOP}".orders WHERE id = $1`,
      [orderId]
    );
    assert.equal(oRow.rows[0].latest_payment_method, null);
    assert.equal(oRow.rows[0].latest_payment_status, null);

    // 4. platform.rpc_core_close_pos_shift usando pagos shift-scoped
    const regIns = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".cash_registers (store_id, name, code)
       VALUES ($1, 'Caja Test R412', $2) RETURNING id`,
      [storeId, `CR-R412-${Date.now()}`]
    );
    const shIns = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".cash_shifts (register_id, cashier_id, cashier_name, status)
       VALUES ($1, $2, 'Cajero Test', 'OPEN') RETURNING id`,
      [regIns.rows[0].id, staffId]
    );
    const shiftOrdIns = await client.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".orders
         (order_number, store_id, shift_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary)
       VALUES ($1, $2, $3, 'Cliente Turno', '04141234567', 'CREATED', 'POS_DESK', 25.00, 25.00)
       RETURNING id`,
      [`TRG-SHF-${Date.now()}`, storeId, shIns.rows[0].id]
    );
    await client.query(
      `INSERT INTO "${SCHEMA_SHOP}".payments
         (order_id, method, amount, currency, status, reference_number)
       VALUES ($1, 'SHIFT_ONLY_TEST', 25.00, 'USD', 'VERIFIED', 'REF-SHF-1')`,
      [shiftOrdIns.rows[0].id]
    );

    await client.query('SAVEPOINT sp_bad_method');
    await assert.rejects(
      client.query(
        `SELECT platform.rpc_core_close_pos_shift($1::text, $2::uuid, '{"FAKE_UNSEEN_METHOD": 1}'::jsonb, '{"FAKE_UNSEEN_METHOD": 1}'::jsonb, 'bad') AS res`,
        [SCHEMA_SHOP, shIns.rows[0].id]
      ),
      /Método de pago desconocido/i
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_bad_method; RELEASE SAVEPOINT sp_bad_method');

    const closeRes = await client.query<{
      res: { success?: boolean; discrepancy_by_method?: Record<string, number> };
    }>(
      `SELECT platform.rpc_core_close_pos_shift($1::text, $2::uuid, '{"SHIFT_ONLY_TEST": 25}'::jsonb, '{"SHIFT_ONLY_TEST": 25}'::jsonb, 'Cierre test') AS res`,
      [SCHEMA_SHOP, shIns.rows[0].id]
    );
    assert.equal(closeRes.rows[0].res?.success, true);
    assert.equal(Number(closeRes.rows[0].res?.discrepancy_by_method?.SHIFT_ONLY_TEST), 0);

    await client.query('ROLLBACK');

    // 5. ACL least-privilege: PUBLIC sin EXECUTE en todas las RPCs; marketos_tenant_runtime solo en runtime RPCs (nunca DDL/provision)
    const aclRes = await client.query<{ proname: string; pub_exec: boolean; rt_exec: boolean }>(
      `SELECT p.proname,
              has_function_privilege('public', p.oid, 'EXECUTE') AS pub_exec,
              has_function_privilege('marketos_tenant_runtime', p.oid, 'EXECUTE') AS rt_exec
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'platform'
         AND p.proname IN (
           '_fn_apply_tenant_r4_fase2_ddl',
           'rpc_apply_core_template',
           'rpc_install_plugin_tables',
           'rpc_provision_tenant',
           'fn_sync_order_latest_payment',
           'rpc_core_close_pos_shift',
           'fn_store_local_yyyymm',
           'rpc_core_record_shrinkage',
           'rpc_core_toggle_quarantine'
         )`
    );
    assert.ok((aclRes.rowCount || 0) >= 9);
    const adminOnly = new Set([
      '_fn_apply_tenant_r4_fase2_ddl',
      'rpc_apply_core_template',
      'rpc_install_plugin_tables',
      'rpc_provision_tenant',
    ]);
    for (const r of aclRes.rows) {
      assert.equal(r.pub_exec, false, `${r.proname} no debe otorgar EXECUTE a PUBLIC`);
      assert.equal(
        r.rt_exec,
        !adminOnly.has(r.proname),
        `${r.proname} ACL incorrecta para marketos_tenant_runtime`
      );
    }
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('R4-12/R4-13 APIs: cero COALESCE ILIKE, sort server-side, branch_delta ?ids= y POST variantes UNNEST', async () => {
  const { pool } = await import('@/lib/db');
  const { cookie, staffId } = await buildOwnerCookieForShopmarket();

  // 1. Cero COALESCE(...) ILIKE en app/api/
  const apiFiles = collectFilesRecursive(path.join(APP_ROOT, 'app/api'), ['.ts', '.tsx']);
  for (const file of apiFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      content,
      /COALESCE\([^)]+\)\s*ILIKE/i,
      `No debe haber COALESCE(...) ILIKE en ${path.relative(APP_ROOT, file)}`
    );
  }

  // Verificar ausencia de NOT EXISTS / LATERAL en orders/route.ts y nav-badges.ts
  const ordersRouteSrc = readApp('app/api/admin/[slug]/orders/route.ts');
  assert.doesNotMatch(ordersRouteSrc, /LEFT JOIN LATERAL/i);
  assert.match(ordersRouteSrc, /latest_payment_method/);
  const navBadgesSrc = readApp('lib/admin/nav-badges.ts');
  assert.doesNotMatch(navBadgesSrc, /NOT EXISTS/i);
  assert.match(navBadgesSrc, /o\.latest_payment_status = 'PENDING'/);

  const { GET: ordersGet } = await import('@/app/api/admin/[slug]/orders/route');
  const { GET: productsGet, POST: productsPost } = await import('@/app/api/admin/[slug]/products/route');
  const { GET: cxcGet } = await import('@/app/api/admin/[slug]/cxc/accounts/route');
  const { GET: cxpGet } = await import('@/app/api/admin/[slug]/cxp/bills/route');
  const { GET: cxpPayGet } = await import('@/app/api/admin/[slug]/cxp/payments/route');
  const { GET: cxpAdvGet } = await import('@/app/api/admin/[slug]/cxp/advances/route');
  const { GET: cxpRecGet } = await import('@/app/api/admin/[slug]/cxp/receipts/route');
  const { GET: docsGet } = await import('@/app/api/tenant/[slug]/fiscal/documents/route');
  const { GET: transfersGet } = await import('@/app/api/tenant/[slug]/transfers/route');
  const { GET: treasuryGet, POST: treasuryPost } = await import('@/app/api/tenant/[slug]/treasury/transfers/route');
  const { GET: batchesGet } = await import('@/app/api/tenant/[slug]/inventory/batches/route');

  assert.match(readApp('app/api/admin/[slug]/cxc/accounts/route.ts'), /WITH paged_accounts AS \(/);
  const batchesRouteSrc = readApp('app/api/tenant/[slug]/inventory/batches/route.ts');
  assert.match(batchesRouteSrc, /quantity:\s*'ib\.current_quantity'/);
  assert.doesNotMatch(batchesRouteSrc, /remaining_quantity/);
  assert.doesNotMatch(
    readApp('app/api/admin/[slug]/plugins/local-venezuela/route.ts'),
    /UPDATE payment_methods SET is_active = \$1,\s*updated_at/i
  );

  const stRes = await pool.query<{ id: string }>(
    `SELECT id FROM "${SCHEMA_SHOP}".stores WHERE is_active = true LIMIT 1`
  );
  const storeId = stRes.rows[0].id;

  let createdProductId: string | null = null;
  let tempRegId: string | null = null;
  let tempShiftId: string | null = null;
  let tempVaultId: string | null = null;
  let tempTransferId: string | null = null;
  let gcTenantId: string | null = null;
  let gcPrevPluginActive: boolean | null | undefined = undefined;
  try {
    // 2. POST producto con variantes via UNNEST + branch_delta ?ids=
    const postRes = await withNextRequestCookies(cookie, () =>
      productsPost(
        new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/products`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: `Producto UNNEST R413 ${Date.now()}`,
            price_primary: 12.5,
            store_id: storeId,
            is_active: true,
            variants: [
              { name: 'Pequeño', price: 12.5, stock: 4, is_default: true },
              { name: 'Grande', price: 18.0, stock: 7, is_default: false },
            ],
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(postRes.status, 200);
    const postData = (await postRes.json()) as { success?: boolean; product?: { id: string } };
    assert.equal(postData.success, true);
    createdProductId = postData.product?.id ?? null;
    assert.ok(createdProductId);

    const varCnt = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "${SCHEMA_SHOP}".product_variants WHERE product_id = $1`,
      [createdProductId]
    );
    assert.equal(varCnt.rows[0].cnt, 2, 'UNNEST debe insertar las 2 variantes');
    const movCnt = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "${SCHEMA_SHOP}".inventory_movements WHERE product_id = $1 AND movement_type = 'INITIAL_STOCK'`,
      [createdProductId]
    );
    assert.equal(movCnt.rows[0].cnt, 2, 'UNNEST debe insertar 2 movimientos INITIAL_STOCK');

    const deltaRes = await withNextRequestCookies(cookie, () =>
      productsGet(
        new NextRequest(
          `http://localhost/api/admin/${SLUG_SHOP}/products?mode=branch_delta&store_id=${storeId}&ids=${createdProductId}`,
          { method: 'GET' }
        ),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(deltaRes.status, 200);
    const deltaJson = (await deltaRes.json()) as { deltas: Record<string, unknown> };
    assert.deepEqual(Object.keys(deltaJson.deltas), [createdProductId]);

    const emptyDeltaRes = await withNextRequestCookies(cookie, () =>
      productsGet(
        new NextRequest(
          `http://localhost/api/admin/${SLUG_SHOP}/products?mode=branch_delta&store_id=${storeId}&ids=bad-id`,
          { method: 'GET' }
        ),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(emptyDeltaRes.status, 200);
    assert.deepEqual(((await emptyDeltaRes.json()) as { deltas: Record<string, unknown> }).deltas, {});

    const { cookie: homedeluxeCookie } = await buildOwnerCookieForShopmarket(
      'homedeluxe2026',
      'tenant_homedeluxe2026'
    );

    // 3. Server sort & pagination across core APIs
    const responses = await Promise.all([
      withNextRequestCookies(cookie, () =>
        ordersGet(
          new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/orders?sort_by=total&sort_dir=asc&page=1&limit=5`),
          { params: Promise.resolve({ slug: SLUG_SHOP }) }
        )
      ),
      withNextRequestCookies(cookie, () =>
        productsGet(
          new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/products?sort_by=price&sort_dir=desc&page=1&limit=5`),
          { params: Promise.resolve({ slug: SLUG_SHOP }) }
        )
      ),
      withNextRequestCookies(cookie, () =>
        cxcGet(
          new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/cxc/accounts?sort_by=balance&sort_dir=desc&search=a&page=1&pageSize=5`),
          { params: Promise.resolve({ slug: SLUG_SHOP }) }
        )
      ),
      withNextRequestCookies(homedeluxeCookie, () =>
        cxpGet(
          new NextRequest(`http://localhost/api/admin/homedeluxe2026/cxp/bills?sort_by=due&sort_dir=asc&search=a&page=1&pageSize=5`),
          { params: Promise.resolve({ slug: 'homedeluxe2026' }) }
        )
      ),
      withNextRequestCookies(cookie, () =>
        docsGet(
          new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/fiscal/documents?sort_by=total&sort_dir=desc&page=1&limit=5`),
          { params: Promise.resolve({ slug: SLUG_SHOP }) }
        )
      ),
      withNextRequestCookies(cookie, () =>
        transfersGet(
          new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/transfers?page=1&limit=5`),
          { params: Promise.resolve({ slug: SLUG_SHOP }) }
        )
      ),
      withNextRequestCookies(cookie, () =>
        treasuryGet(
          new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/treasury/transfers?sort_by=folio&sort_dir=asc&page=1&limit=5`),
          { params: Promise.resolve({ slug: SLUG_SHOP }) }
        )
      ),
    ]);

    for (const [idx, res] of responses.entries()) {
      assert.equal(res.status, 200, `Endpoint #${idx} debe responder HTTP 200`);
    }
    const trJson = (await responses[5].json()) as { pagination?: { page: number; limit: number } };
    assert.equal(trJson.pagination?.page, 1);
    assert.equal(trJson.pagination?.limit, 5);

    const treasJson = (await responses[6].json()) as {
      accounts?: Array<Record<string, unknown>>;
      pagination?: { page: number; limit: number };
    };
    assert.equal(treasJson.pagination?.page, 1);
    for (const acc of treasJson.accounts || []) {
      assert.equal('details' in acc, false, 'treasury/transfers no debe exponer pa.details JSONB');
    }

    // 4. UUID inválidos en query params CxP -> 400 limpio (no 500 PG 22P02)
    const [badCxpBillRes, badCxpPayRes, badCxpAdvRes, badCxpRecRes] = await Promise.all([
      withNextRequestCookies(homedeluxeCookie, () =>
        cxpGet(
          new NextRequest(`http://localhost/api/admin/homedeluxe2026/cxp/bills?supplier_id=bad-uuid`),
          { params: Promise.resolve({ slug: 'homedeluxe2026' }) }
        )
      ),
      withNextRequestCookies(homedeluxeCookie, () =>
        cxpPayGet(
          new NextRequest(`http://localhost/api/admin/homedeluxe2026/cxp/payments?bill_id=bad-uuid`),
          { params: Promise.resolve({ slug: 'homedeluxe2026' }) }
        )
      ),
      withNextRequestCookies(homedeluxeCookie, () =>
        cxpAdvGet(
          new NextRequest(`http://localhost/api/admin/homedeluxe2026/cxp/advances?supplier_id=bad-uuid`),
          { params: Promise.resolve({ slug: 'homedeluxe2026' }) }
        )
      ),
      withNextRequestCookies(homedeluxeCookie, () =>
        cxpRecGet(
          new NextRequest(`http://localhost/api/admin/homedeluxe2026/cxp/receipts?supplier_id=bad-uuid`),
          { params: Promise.resolve({ slug: 'homedeluxe2026' }) }
        )
      ),
    ]);
    assert.equal(badCxpBillRes.status, 400, 'cxp/bills?supplier_id inválido debe responder 400');
    assert.equal(badCxpPayRes.status, 400, 'cxp/payments?bill_id inválido debe responder 400');
    assert.equal(badCxpAdvRes.status, 400, 'cxp/advances?supplier_id inválido debe responder 400');
    assert.equal(badCxpRecRes.status, 400, 'cxp/receipts?supplier_id inválido debe responder 400');

    // 4b. GET /inventory/batches?sort_by=quantity (verifica ib.current_quantity sin PG 42703)
    const gcTenantRes = await pool.query<{ id: string }>(
      `SELECT id FROM platform.tenants WHERE slug = 'garagechilling53' LIMIT 1`
    );
    gcTenantId = gcTenantRes.rows[0]?.id ?? null;
    if (gcTenantId) {
      const prevPlugRes = await pool.query<{ is_active: boolean }>(
        `SELECT is_active FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'inventory_batches' LIMIT 1`,
        [gcTenantId]
      );
      gcPrevPluginActive = prevPlugRes.rows[0]?.is_active ?? null;
      await pool.query(
        `INSERT INTO platform.tenant_plugins (tenant_id, plugin_id, is_active)
         VALUES ($1, 'inventory_batches', true)
         ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET is_active = true`,
        [gcTenantId]
      );
      const { cookie: gcCookie } = await buildOwnerCookieForShopmarket(
        'garagechilling53',
        'tenant_garagechilling53'
      );
      const batchesRes = await withNextRequestCookies(gcCookie, () =>
        batchesGet(
          new NextRequest(
            `http://localhost/api/tenant/garagechilling53/inventory/batches?sort_by=quantity&sort_dir=desc&page=1&limit=5`
          ),
          { params: Promise.resolve({ slug: 'garagechilling53' }) }
        )
      );
      assert.equal(batchesRes.status, 200, 'inventory/batches?sort_by=quantity debe responder HTTP 200');
    }

    // 5. E2E POST /treasury/transfers SHIFT_TO_VAULT (verifica JOIN cash_registers.store_id)
    const regIns = await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".cash_registers (store_id, name, code)
       VALUES ($1, 'Caja Test Transfer', $2) RETURNING id`,
      [storeId, `CR-TRS-${Date.now()}`]
    );
    tempRegId = regIns.rows[0].id;
    const shIns = await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".cash_shifts (register_id, cashier_id, cashier_name, status)
       VALUES ($1, $2, 'Cajero Test', 'OPEN') RETURNING id`,
      [tempRegId, staffId]
    );
    tempShiftId = shIns.rows[0].id;
    const vaultIns = await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_SHOP}".cxp_payment_accounts (name, type, account_scope, store_id, currency, is_active, track_running_balance)
       VALUES ($1, 'CASH', 'STORE_SAFE_VAULT', $2, 'USD', true, true) RETURNING id`,
      [`Bóveda Test ${Date.now()}`, storeId]
    );
    tempVaultId = vaultIns.rows[0].id;

    const shiftTransferRes = await withNextRequestCookies(cookie, () =>
      treasuryPost(
        new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/treasury/transfers`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            transfer_kind: 'SHIFT_TO_VAULT',
            source_shift_id: tempShiftId,
            destination_account_id: tempVaultId,
            sent_amount_original: 15,
            auto_confirm: false,
            idempotency_key: crypto.randomUUID(),
          }),
        }),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(shiftTransferRes.status, 201, 'SHIFT_TO_VAULT debe responder HTTP 201 sin error 42703');
    const shiftTransferJson = (await shiftTransferRes.json()) as {
      success?: boolean;
      result?: { transfer_id?: string };
    };
    assert.equal(shiftTransferJson.success, true);
    tempTransferId = shiftTransferJson.result?.transfer_id ?? null;
    assert.ok(tempTransferId, 'SHIFT_TO_VAULT debe retornar transfer_id');
  } finally {
    if (gcTenantId && gcPrevPluginActive !== undefined) {
      if (gcPrevPluginActive === null) {
        await pool
          .query(`DELETE FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'inventory_batches'`, [gcTenantId])
          .catch(() => {});
      } else {
        await pool
          .query(`UPDATE platform.tenant_plugins SET is_active = $2 WHERE tenant_id = $1 AND plugin_id = 'inventory_batches'`, [gcTenantId, gcPrevPluginActive])
          .catch(() => {});
      }
    }
    if (tempTransferId) {
      await pool.query(`DELETE FROM "${SCHEMA_SHOP}".treasury_account_ledger WHERE reference_id = $1`, [tempTransferId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA_SHOP}".treasury_internal_transfers WHERE id = $1`, [tempTransferId]).catch(() => {});
    }
    if (tempShiftId) {
      await pool.query(`DELETE FROM "${SCHEMA_SHOP}".cash_shifts WHERE id = $1`, [tempShiftId]).catch(() => {});
    }
    if (tempRegId) {
      await pool.query(`DELETE FROM "${SCHEMA_SHOP}".cash_registers WHERE id = $1`, [tempRegId]).catch(() => {});
    }
    if (tempVaultId) {
      await pool.query(`DELETE FROM "${SCHEMA_SHOP}".cxp_payment_accounts WHERE id = $1`, [tempVaultId]).catch(() => {});
    }
    if (createdProductId) {
      await pool.query(`DELETE FROM "${SCHEMA_SHOP}".inventory_movements WHERE product_id = $1`, [createdProductId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA_SHOP}".inventory WHERE product_id = $1`, [createdProductId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA_SHOP}".product_variants WHERE product_id = $1`, [createdProductId]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA_SHOP}".products WHERE id = $1`, [createdProductId]).catch(() => {});
    }
  }
});

test('R4-12/R4-13 KDS Broadcast HMAC, POS keyset, Dexie v6 y aislamiento overlay cache', async () => {
  const { pool } = await import('@/lib/db');
  const { cookie } = await buildOwnerCookieForShopmarket();
  const { deriveTenantRealtimeChannelName } = await import('@/lib/realtime/channel-auth');
  const { getTenantCacheInvalidationTags } = await import('@/lib/tenant');

  // 1. KDS Broadcast HMAC y contratos
  const kdsChannel = deriveTenantRealtimeChannelName(SLUG_SHOP, 'kds');
  const ordersChannel = deriveTenantRealtimeChannelName(SLUG_SHOP, 'orders');
  assert.notEqual(kdsChannel, ordersChannel);
  assert.match(kdsChannel, /^rt_[0-9a-f]{32}$/);

  const kdsHelperLines = readApp('lib/realtime/tenant-kds-channel.ts').trimEnd().split('\n').length;
  assert.ok(kdsHelperLines <= 30, `tenant-kds-channel.ts (${kdsHelperLines}L) debe ser <= 30 líneas`);
  const kdsClientSrc = readApp('app/t/[slug]/(admin)/admin/kds/kds-client.tsx');
  assert.doesNotMatch(kdsClientSrc, /postgres_changes/);
  assert.match(kdsClientSrc, /subscribeToTenantKds/);
  assert.match(kdsClientSrc, /15000/);
  assert.match(kdsClientSrc, /\[slug,\s*realtimeChannelName,\s*initialStoreId\]/);

  for (const rel of [
    'app/api/tenant/[slug]/food-service/tables/[id]/order/route.ts',
    'app/api/tenant/[slug]/food-service/kds/route.ts',
    'app/api/tenant/[slug]/food-service/kds/[id]/route.ts',
    'app/api/admin/[slug]/orders/[id]/route.ts',
  ]) {
    assert.match(readApp(rel), /scheduleTenantKdsBroadcast/, `${rel} debe emitir evento KDS`);
  }

  // 2. POS keyset pagination + Dexie v6 + overlay ?ids= + tag isolation
  const { GET: posProductsGet } = await import('@/app/api/tenant/[slug]/pos/products/route');
  const page1Res = await withNextRequestCookies(cookie, () =>
    posProductsGet(
      new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/pos/products?keyset=1&limit=2`),
      { params: Promise.resolve({ slug: SLUG_SHOP }) }
    )
  );
  assert.equal(page1Res.status, 200);
  const p1 = (await page1Res.json()) as {
    products: Array<{ id: string }>;
    has_more?: boolean;
    next_cursor?: string | null;
  };
  assert.equal(typeof p1.has_more, 'boolean');
  if (p1.has_more && p1.next_cursor) {
    const page2Res = await withNextRequestCookies(cookie, () =>
      posProductsGet(
        new NextRequest(
          `http://localhost/api/tenant/${SLUG_SHOP}/pos/products?keyset=1&limit=2&cursor=${encodeURIComponent(p1.next_cursor!)}`
        ),
        { params: Promise.resolve({ slug: SLUG_SHOP }) }
      )
    );
    assert.equal(page2Res.status, 200);
    const p2 = (await page2Res.json()) as { products: Array<{ id: string }> };
    const p1Ids = new Set(p1.products.map((x) => x.id));
    for (const item of p2.products) {
      assert.equal(p1Ids.has(item.id), false, 'Keyset cursor no debe repetir IDs entre páginas');
    }
  }

  const storeA = crypto.randomUUID();
  const storeB = crypto.randomUUID();
  const overlayTags = getTenantCacheInvalidationTags(SLUG_SHOP, 'overlay', [storeA]);
  assert.ok(overlayTags.includes(`tenant-overlay-${SLUG_SHOP}-${storeA}`));
  assert.equal(overlayTags.includes(`tenant-catalog-${SLUG_SHOP}`), false);
  assert.equal(overlayTags.includes(`tenant-overlay-${SLUG_SHOP}-${storeB}`), false);

  const pRow = await pool.query<{ id: string }>(`SELECT id FROM "${SCHEMA_SHOP}".products LIMIT 1`);
  if (pRow.rows[0]) {
    const oneId = pRow.rows[0].id;
    const { GET: overlayGet } = await import('@/app/api/tenant/[slug]/storefront/overlay/route');
    const ovRes = await overlayGet(
      new NextRequest(`http://localhost/api/tenant/${SLUG_SHOP}/storefront/overlay?ids=${oneId}`),
      { params: Promise.resolve({ slug: SLUG_SHOP }) }
    );
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as {
      stock_by_product: Record<string, number>;
      price_overrides: Record<string, number>;
    };
    for (const k of Object.keys(ovJson.stock_by_product)) {
      assert.equal(k, oneId);
    }
    for (const k of Object.keys(ovJson.price_overrides)) {
      assert.equal(k, oneId);
    }
  }

  const offlineDbSrc = readApp('lib/pos/offline-db.ts');
  assert.match(offlineDbSrc, /version\(6\)/);
  assert.match(offlineDbSrc, /catalog_products:\s*'\[cache_key\+id\]/);
});

test('R4-12/R4-14 Streaming CSV Export + semáforo 429 y RedisCacheHandler per-tag TTL', async () => {
  const { cookie } = await buildOwnerCookieForShopmarket();
  const { GET: exportGet } = await import('@/app/api/admin/[slug]/reports/export/route');

  // 1. Streaming CSV & 429 semaphore
  const res1 = await withNextRequestCookies(cookie, () =>
    exportGet(
      new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/reports/export?preset=7d`),
      { params: Promise.resolve({ slug: SLUG_SHOP }) }
    )
  );
  assert.equal(res1.status, 200);
  assert.match(res1.headers.get('content-type') || '', /text\/csv/);

  const res2 = await withNextRequestCookies(cookie, () =>
    exportGet(
      new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/reports/export?preset=7d`),
      { params: Promise.resolve({ slug: SLUG_SHOP }) }
    )
  );
  assert.equal(res2.status, 429);
  assert.equal(res2.headers.get('retry-after'), '5');

  const csvBody = await res1.text();
  assert.match(csvBody, /Orden|Número|Total/i);

  // Después de finalizar res1, el slot debe liberarse limpiamente
  const res3 = await withNextRequestCookies(cookie, () =>
    exportGet(
      new NextRequest(`http://localhost/api/admin/${SLUG_SHOP}/reports/export?preset=7d`),
      { params: Promise.resolve({ slug: SLUG_SHOP }) }
    )
  );
  assert.equal(res3.status, 200);
  await res3.body?.cancel();

  // 2. cache-handler.mjs per-tag TTL spy
  const { default: RedisCacheHandler } = await import('../../cache-handler.mjs');
  const calls: string[][] = [];
  const store = new Map<string, string>();
  const spyRedis = {
    async command(...args: unknown[]) {
      const strArgs = args.map((a) => String(a));
      calls.push(strArgs);
      const cmd = strArgs[0].toUpperCase();
      if (cmd === 'INCR') {
        const next = Number(store.get(strArgs[1]) ?? 0) + 1;
        store.set(strArgs[1], String(next));
        return next;
      }
      if (cmd === 'EXPIRE') {
        return 1;
      }
      if (cmd === 'SET') {
        store.set(strArgs[1], strArgs[2]);
        return 'OK';
      }
      if (cmd === 'GET') {
        return store.get(strArgs[1]) ?? null;
      }
      if (cmd === 'MGET') {
        return strArgs.slice(1).map((k) => store.get(k) ?? null);
      }
      return null;
    },
  };

  const handler = new RedisCacheHandler({
    prefix: 'test:r412:',
    redisClient: spyRedis,
    tagTtlSeconds: 172800,
  });

  await handler.revalidateTag('tenant-overlay-shopmarket-s1', { expire: 0 });
  await handler.revalidateTag('tenant-catalog-shopmarket', { expire: 60 });
  await handler.set('k1', { kind: 'FETCH', data: { body: 'ok' } }, { tags: ['tenant-overlay-shopmarket-s1'], revalidate: 120 });
  const got = await handler.get('k1', { tags: ['tenant-overlay-shopmarket-s1'] });
  assert.ok(got);

  assert.equal(
    calls.some((c) => ['HSET', 'HINCRBY', 'HGETALL', 'HGET'].includes(c[0].toUpperCase())),
    false,
    'No deben existir operaciones globales de hash tagver/tagstale'
  );
  assert.ok(
    calls.some((c) => c[0] === 'INCR' && c[1] === 'test:r412:tagver:tenant-overlay-shopmarket-s1')
  );
  assert.ok(
    calls.some((c) => c[0] === 'EXPIRE' && c[1] === 'test:r412:tagver:tenant-overlay-shopmarket-s1' && c[2] === '172800')
  );
  assert.ok(
    calls.some((c) => c[0] === 'MGET' && c[1] === 'test:r412:tagver:tenant-overlay-shopmarket-s1')
  );
});

test('R4-14 Contratos SSR dedupe y pos/sync batch pre-load (cero N+1 de catálogo)', async () => {
  const { pool } = await import('@/lib/db');
  const { preloadCatalogForItems, resolveServerCatalogPrices } = await import(
    '@/lib/orders/authoritative-pricing'
  );

  // 1. Contratos SSR
  const adminLayout = readApp('app/t/[slug]/(admin)/layout.tsx');
  assert.match(adminLayout, /unstable_cache/);
  assert.match(adminLayout, /getCachedTenantShell/);
  assert.equal((adminLayout.match(/withTenantDb\(/g) || []).length, 1);
  assert.doesNotMatch(adminLayout, /\bpool\.query\b/);

  for (const rel of [
    'app/t/[slug]/login/page.tsx',
    'app/t/[slug]/(storefront)/checkout/page.tsx',
    'app/t/[slug]/(storefront)/order-success/[orderId]/page.tsx',
    'app/api/admin/[slug]/payment-methods/route.ts',
    'app/t/[slug]/(admin)/admin/payroll/page.tsx',
    'app/t/[slug]/(admin)/admin/cxp/page.tsx',
    'app/t/[slug]/(admin)/admin/cxc/page.tsx',
  ]) {
    const src = readApp(rel);
    assert.doesNotMatch(src, /FROM platform\.tenant_plugins/i, `${rel} no debe re-consultar platform.tenant_plugins`);
    assert.doesNotMatch(src, /\bpool\.query\b/, `${rel} no debe usar pool.query`);
  }

  // 2. preloadCatalogForItems evita N+1 DB dentro de resolveServerCatalogPrices
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${SCHEMA_SHOP}", platform, public`);
    const stRes = await client.query<{ id: string }>(
      `SELECT id FROM stores WHERE is_active = true LIMIT 1`
    );
    const prodsRes = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM products WHERE is_active = true AND deleted_at IS NULL LIMIT 2`
    );
    assert.ok(stRes.rows[0] && prodsRes.rows.length > 0);
    const storeId = stRes.rows[0].id;
    const sampleItems = prodsRes.rows.map((p) => ({
      product_id: p.id,
      product_name: p.name,
      quantity: 2,
    }));

    const expectedDirect = await resolveServerCatalogPrices(client, storeId, [sampleItems[0]], {
      allowInactiveForOffline: true,
    });
    const preloaded = await preloadCatalogForItems(client, storeId, sampleItems);

    let spyQueryCount = 0;
    const origQuery = client.query.bind(client);
    const spyClient = new Proxy(client, {
      get(target, prop, receiver) {
        if (prop === 'query') {
          return (...args: unknown[]) => {
            spyQueryCount += 1;
            return (origQuery as (...a: unknown[]) => unknown)(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as PoolClient;

    const fromPreloaded = await resolveServerCatalogPrices(spyClient, storeId, [sampleItems[0]], {
      allowInactiveForOffline: true,
      preloaded,
    });
    assert.equal(spyQueryCount, 0, 'Con preloaded, resolveServerCatalogPrices debe ejecutar 0 SQLs');
    assert.deepEqual(fromPreloaded, expectedDirect);
    await client.query('ROLLBACK');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});
