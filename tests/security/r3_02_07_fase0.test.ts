import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

const MASTER_DB_URL =
  process.env.DATABASE_URL || 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.DATABASE_URL ??= MASTER_DB_URL;
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r302-07-test-key';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const REPO_ROOT = path.resolve(APP_ROOT, '..');

function readApp(rel: string): string {
  return fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
}

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('R3-02 PG Multi-Tenant Guards: rpc_check_payment_fraud, rpc_rate_limit_hit y _fn_assert_safe_tenant_ddl', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  const probeHash = crypto.createHash('sha256').update(`r302-probe-${Date.now()}`).digest('hex');
  const probeRateKey = `cp-login-r302-${Date.now()}@marketos.test`;

  try {
    const tenantsRes = await client.query<{ id: string; db_schema_name: string }>(
      `SELECT id, db_schema_name FROM platform.tenants WHERE status IN ('active', 'trial') ORDER BY db_schema_name ASC LIMIT 2`
    );
    assert.ok(tenantsRes.rows.length >= 2, 'Se requieren al menos 2 tenants en BD local');
    const [tA, tB] = tenantsRes.rows;

    // 1. Fraude cross-tenant no filtra first_seen_tenant_id y valida current_user -> p_tenant_id
    await client.query(
      `INSERT INTO platform.proof_of_payment_fingerprints
         (file_hash_sha256, first_seen_tenant_id, order_reference_number, bank_source, reported_amount, status)
       VALUES ($1, $2, 'REF998877', 'BANESCO', 50.00, 'VALID')`,
      [probeHash, tA.id]
    );

    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE "role_${tB.db_schema_name}"`);

    await client.query(`SAVEPOINT sp_r302_cross`);
    await assert.rejects(
      () =>
        client.query(`SELECT platform.rpc_check_payment_fraud($1, $2::uuid, 'REF998877', 'BANESCO', 50.00)`, [
          probeHash,
          tA.id,
        ]),
      (err: unknown) => (err as { code?: string })?.code === '42501'
    );
    await client.query(`ROLLBACK TO SAVEPOINT sp_r302_cross`);
    await client.query(`RELEASE SAVEPOINT sp_r302_cross`);

    await client.query(`SAVEPOINT sp_r302_runtime_spoof`);
    await client.query(`SET LOCAL ROLE marketos_tenant_runtime`);
    await assert.rejects(
      () =>
        client.query(`SELECT platform.rpc_check_payment_fraud($1, $2::uuid, 'REF998877', 'BANESCO', 50.00)`, [
          probeHash,
          tA.id,
        ]),
      (err: unknown) => (err as { code?: string })?.code === '42501'
    );
    await client.query(`ROLLBACK TO SAVEPOINT sp_r302_runtime_spoof`);
    await client.query(`RELEASE SAVEPOINT sp_r302_runtime_spoof`);

    const fraudRes = await client.query<{ res: Record<string, unknown> }>(
      `SELECT platform.rpc_check_payment_fraud($1, $2::uuid, 'REF123456', 'BANESCO', 50.00) AS res`,
      [probeHash, tB.id]
    );
    const fraudObj = fraudRes.rows[0].res;
    assert.equal(fraudObj.is_fraud, true);
    assert.equal(fraudObj.reason, 'DUPLICATE_RECEIPT_ACROSS_TENANTS');
    assert.equal('first_seen_tenant_id' in fraudObj, false, 'No debe exponer first_seen_tenant_id cross-tenant');

    // 2. rpc_rate_limit_hit: aislamiento de namespace por current_user y clamp <= 3600000ms
    const beforeMs = Date.now();
    const rlRes = await client.query<{ res: { allowed: boolean; reset_at_ms: number } }>(
      `SELECT platform.rpc_rate_limit_hit($1, 5, 999999999) AS res`,
      [probeRateKey]
    );
    assert.equal(rlRes.rows[0].res.allowed, true);
    assert.ok(rlRes.rows[0].res.reset_at_ms - beforeMs <= 3_605_000, 'Ventana rate_limit debe clampearse a <= 1h');
    await client.query('COMMIT');

    const bucketRows = await client.query<{ bucket_key: string }>(
      `SELECT bucket_key FROM platform.rate_limit_buckets WHERE bucket_key LIKE $1`,
      [`%${probeRateKey}%`]
    );
    assert.equal(bucketRows.rows[0]?.bucket_key, `role_${tB.db_schema_name}:${probeRateKey}`);

    // 3. _fn_assert_safe_tenant_ddl bloquea DO '...', COPY TO y tablas sensibles de plataforma
    const dangerousDdls = [
      `DO 'BEGIN PERFORM 1; END'; -- %I`,
      `COPY %I.orders TO '/tmp/leak.csv';`,
      `SELECT * FROM tenants; -- %I`,
      `UPDATE domains SET domain = 'x'; -- %I`,
      `DELETE FROM proof_of_payment_fingerprints; -- %I`,
    ];
    for (const ddl of dangerousDdls) {
      await assert.rejects(
        () => client.query(`SELECT platform._fn_assert_safe_tenant_ddl($1)`, [ddl]),
        /Seguridad Multi-Tenant/i,
        `DDL peligroso no bloqueado: ${ddl}`
      );
    }
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client
      .query(`DELETE FROM platform.proof_of_payment_fingerprints WHERE file_hash_sha256 = $1`, [probeHash])
      .catch(() => {});
    await client
      .query(`DELETE FROM platform.rate_limit_buckets WHERE bucket_key LIKE $1`, [`%${probeRateKey}%`])
      .catch(() => {});
    client.release();
  }
});

test('R3-03 Storefront CASH PENDING vs POS_DESK VERIFIED, CASH_EUR = EUR / cross-rate y toggleProduct86', async () => {
  const { pool } = await import('@/lib/db');
  const { convertCurrencyAmount, resolveCashMethodCurrency } = await import('@/lib/currency');

  assert.equal(resolveCashMethodCurrency('CASH_EUR', 'USD', 'VES', 'LOCAL'), 'EUR');
  assert.equal(
    convertCurrencyAmount({
      amount: 100,
      fromCurrency: 'EUR',
      toCurrency: 'USD',
      primaryCurrency: 'USD',
      secondaryCurrency: 'VES',
      exchangeRate: 50,
      rateVesUsd: 50,
      rateEurUsd: 55,
    }),
    110
  );
  assert.equal(
    convertCurrencyAmount({
      amount: 110,
      fromCurrency: 'USD',
      toCurrency: 'EUR',
      primaryCurrency: 'USD',
      secondaryCurrency: 'VES',
      exchangeRate: 50,
      rateVesUsd: 50,
      rateEurUsd: 55,
    }),
    100
  );

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pmRes = await client.query<{ currency: string }>(
      `SELECT currency FROM tenant_homedeluxe2026.payment_methods WHERE code = 'CASH_EUR'`
    );
    if ((pmRes.rowCount || 0) > 0) {
      assert.equal(pmRes.rows[0].currency, 'EUR');
    }

    const storeRes = await client.query<{ id: string }>(
      `SELECT id FROM tenant_homedeluxe2026.stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
    );
    const prodRes = await client.query<{ id: string; name: string; price_primary: string }>(
      `INSERT INTO tenant_homedeluxe2026.products (name, slug, price_primary, current_stock, track_inventory, is_active)
       VALUES ('Probe R303', $1, 10.00, 50, false, true)
       RETURNING id, name, price_primary`,
      [`probe-r303-${Date.now()}`]
    );
    const storeId = storeRes.rows[0].id;
    const prod = prodRes.rows[0];

    const webRes = await client.query<{ res: { order_id: string } }>(
      `SELECT platform.rpc_core_create_order('tenant_homedeluxe2026', $1::jsonb) AS res`,
      [
        JSON.stringify({
          order_source: 'STOREFRONT',
          store_id: storeId,
          delivery_type: 'PICKUP',
          customer_name: 'Web Cash Probe',
          customer_phone: '04141234567',
          subtotal_primary: 10,
          total_primary: 10,
          exchange_rate_applied: 50,
          items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: 10, total_price_primary: 10 }],
          payment: { method: 'CASH_USD', amount: 10, currency: 'USD' },
        }),
      ]
    );
    const webPay = await client.query<{ status: string }>(
      `SELECT status FROM tenant_homedeluxe2026.payments WHERE order_id = $1`,
      [webRes.rows[0].res.order_id]
    );
    assert.equal(webPay.rows[0].status, 'PENDING', 'Storefront CASH_USD debe iniciar PENDING');

    const posRes = await client.query<{ res: { order_id: string } }>(
      `SELECT platform.rpc_core_create_order('tenant_homedeluxe2026', $1::jsonb) AS res`,
      [
        JSON.stringify({
          order_source: 'POS_DESK',
          store_id: storeId,
          delivery_type: 'POS_DESK',
          customer_name: 'POS Cash Probe',
          customer_phone: '04141234567',
          subtotal_primary: 10,
          total_primary: 10,
          exchange_rate_applied: 50,
          items: [{ product_id: prod.id, product_name: prod.name, quantity: 1, unit_price_primary: 10, total_price_primary: 10 }],
          payment: { method: 'CASH_USD', amount: 10, currency: 'USD' },
        }),
      ]
    );
    const posPay = await client.query<{ status: string }>(
      `SELECT status FROM tenant_homedeluxe2026.payments WHERE order_id = $1`,
      [posRes.rows[0].res.order_id]
    );
    assert.equal(posPay.rows[0].status, 'VERIFIED', 'POS mostrador CASH_USD debe iniciar VERIFIED');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }

  const fsLib = readApp('lib/plugins/food-service.ts');
  assert.match(fsLib, /export async function toggleProduct86[\s\S]*withTenantDb\(/);
  const route86 = readApp('app/api/tenant/[slug]/food-service/86/route.ts');
  assert.match(route86, /invalidateTenantCache\(slug,\s*'overlay',\s*'immediate',\s*storeId\)/);
});

test('R3-04 POS Fiscal & Savepoints: pos_allow_cashier_switch, taxes.*, quote scope y savepoints', async () => {
  const {
    computeAuthoritativePosSaleTotals,
    resolveAuthoritativePosDocType,
  } = await import('@/lib/orders/authoritative-pricing');
  const { DEFAULT_BILLING_POLICY } = await import('@/lib/fiscal/types');

  assert.equal(
    resolveAuthoritativePosDocType({
      requestedDocType: 'NONE',
      billingPolicy: { ...DEFAULT_BILLING_POLICY, pos_default_document: 'INVOICE', pos_allow_cashier_switch: false },
    }),
    'INVOICE'
  );

  const nestedTaxOut = computeAuthoritativePosSaleTotals({
    lines: [{ quantity: 1, unit_price_primary: 100, total_price_primary: 100, is_tax_exempt: false }],
    settingsValue: { taxes: { tax_enabled: true, tax_rate: 8, prices_include_tax: false } },
    billingPolicy: { ...DEFAULT_BILLING_POLICY, pos_default_document: 'INVOICE', pos_allow_cashier_switch: false },
    defaultRate: 50,
    primaryCurrency: 'USD',
    paymentMethod: 'CASH_LOCAL',
    paymentCurrency: 'VES',
    shippingPrimary: 0,
    fiscalDocumentType: 'NONE',
    isLocalVenezuela: true,
    igtfEnabled: true,
  });
  assert.equal(nestedTaxOut.taxPrimary, 8);
  assert.equal(nestedTaxOut.totalPrimary, 108);

  const posSyncSrc = readApp('app/api/pos/sync/route.ts');
  assert.match(posSyncSrc, /assertQuoteStoreScope\(/);
  assert.match(posSyncSrc, /SAVEPOINT \$\{preSp\}/);
  assert.match(posSyncSrc, /resolveAuthoritativePosDocType\(/);
  assert.doesNotMatch(posSyncSrc, /d\.fiscal_error\s*=\s*docErr\s+instanceof\s+Error\s*\?\s*docErr\.message/);
});

test('R3-05 Cancelación Atómica Completa: pagos, CxC (bloqueo 409 con abonos), comisiones, dispatch y KDS', async () => {
  const { pool } = await import('@/lib/db');
  const {
    cancelOrderInventoryAndDocsInTx,
    OrderCancellationConflictError,
  } = await import('@/lib/orders/cancel-order');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO tenant_homedeluxe2026, platform, public, pg_temp`);

    const storeRes = await client.query<{ id: string }>(`SELECT id FROM stores LIMIT 1`);
    const custRes = await client.query<{ id: string }>(`SELECT id FROM customers LIMIT 1`);
    const staffRes = await client.query<{ id: string }>(`SELECT id FROM staff_profiles LIMIT 1`);
    const storeId = storeRes.rows[0].id;
    const customerId = custRes.rows[0]?.id;
    const staffId = staffRes.rows[0]?.id;

    const ordRes = await client.query<{ id: string; order_number: string }>(
      `INSERT INTO orders (order_number, store_id, customer_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary)
       VALUES ($1, $2, $3, 'Test Cancel', '04140000000', 'CONFIRMED', 'DELIVERY', 20.00, 20.00)
       RETURNING id, order_number`,
      [`R305-${Date.now()}`, storeId, customerId]
    );
    const { id: orderId, order_number: orderNumber } = ordRes.rows[0];

    await client.query(
      `INSERT INTO payments (order_id, method, amount, currency, status) VALUES ($1, 'PAGO_MOVIL', 20.00, 'VES', 'PENDING')`,
      [orderId]
    );
    const cxcRes = await client.query<{ id: string }>(
      `INSERT INTO cxc_accounts (account_number, order_id, customer_id, seller_id, account_type, custody_status, original_amount_primary, original_amount_usd, financed_amount_primary, financed_amount_usd, balance_primary, balance_usd, due_date, status)
       VALUES ($1, $2, $3, $4, 'LAYAWAY', 'IN_CUSTODY', 20.00, 20.00, 20.00, 20.00, 20.00, 20.00, CURRENT_DATE + 15, 'CURRENT')
       RETURNING id`,
      [`CXC-R305-${Date.now()}`, orderId, customerId, staffId]
    );
    const cxcId = cxcRes.rows[0].id;
    await client.query(
      `INSERT INTO cxc_financing_tranches (account_id, tranche_number, tranche_name, expected_amount_primary, expected_amount_usd, expected_date, status)
       VALUES ($1, 1, 'Cuota 1', 20.00, 20.00, CURRENT_DATE + 14, 'PENDING')`,
      [cxcId]
    );
    await client.query(
      `INSERT INTO sales_commissions (order_id, rep_id, sale_total_primary, commission_rate_percent, commission_amount_primary, status)
       VALUES ($1, $2, 20.00, 5.00, 1.00, 'PENDING')`,
      [orderId, staffId]
    );
    await client.query(
      `INSERT INTO df_dispatch_routes (order_id, delivery_address, customer_name, customer_phone, status)
       VALUES ($1, 'Calle Prueba 123', 'Test Cancel', '04140000000', 'ASSIGNED')`,
      [orderId]
    );

    // Sub-prueba 1: abono posterior registrado -> debe lanzar 409 OrderCancellationConflictError
    await client.query('SAVEPOINT sp_test_subsequent_pay');
    await client.query(
      `INSERT INTO cxc_payments (receipt_number, account_id, is_down_payment, amount_primary, amount_usd, amount_original, currency, payment_method, balance_before_primary, balance_before_usd, balance_after_primary, balance_after_usd)
       VALUES ($1, $2, false, 5.00, 5.00, 5.00, 'USD', 'CASH_USD', 20.00, 20.00, 15.00, 15.00)`,
      [`REC-R305-${Date.now()}`, cxcId]
    );
    await assert.rejects(
      () =>
        cancelOrderInventoryAndDocsInTx(client, {
          schemaName: 'tenant_homedeluxe2026',
          orderId,
          orderNumber,
          staffId,
          voidDocuments: false,
        }),
      (e) => e instanceof OrderCancellationConflictError && e.statusCode === 409
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_test_subsequent_pay');
    await client.query('RELEASE SAVEPOINT sp_test_subsequent_pay');

    // Sub-prueba 2: sin abonos posteriores -> reversa pagos, CxC, tramos, comisiones y dispatch
    await cancelOrderInventoryAndDocsInTx(client, {
      schemaName: 'tenant_homedeluxe2026',
      orderId,
      orderNumber,
      staffId,
      voidDocuments: false,
    });

    const pRow = await client.query<{ status: string }>(`SELECT status FROM payments WHERE order_id = $1`, [orderId]);
    assert.equal(pRow.rows[0].status, 'REJECTED');
    const cxcAfter = await client.query<{ status: string; custody_status: string; balance_primary: string }>(
      `SELECT status, custody_status, balance_primary FROM cxc_accounts WHERE id = $1`,
      [cxcId]
    );
    assert.equal(cxcAfter.rows[0].status, 'CANCELLED');
    assert.equal(cxcAfter.rows[0].custody_status, 'CANCELLED_FORFEITED');
    assert.equal(Number(cxcAfter.rows[0].balance_primary), 0);

    const trAfter = await client.query<{ status: string }>(`SELECT status FROM cxc_financing_tranches WHERE account_id = $1`, [cxcId]);
    assert.equal(trAfter.rows[0].status, 'CANCELLED');
    const commAfter = await client.query<{ status: string }>(`SELECT status FROM sales_commissions WHERE order_id = $1`, [orderId]);
    assert.equal(commAfter.rows[0].status, 'CANCELLED');
    const dfAfter = await client.query<{ status: string }>(`SELECT status FROM df_dispatch_routes WHERE order_id = $1`, [orderId]);
    assert.equal(dfAfter.rows[0].status, 'FAILED');
    await client.query('ROLLBACK');

    // Sub-prueba 3: comandas KDS en tenant con food_service (tenant_machatexmex)
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO tenant_machatexmex, platform, public, pg_temp`);
    const fsStoreRes = await client.query<{ id: string }>(`SELECT id FROM stores LIMIT 1`);
    const fsCustRes = await client.query<{ id: string }>(`SELECT id FROM customers LIMIT 1`);
    const fsProdRes = await client.query<{ id: string }>(
      `INSERT INTO products (name, slug, price_primary, current_stock, track_inventory, is_active)
       VALUES ('Probe KDS Cancel', $1, 15.00, 10, false, true)
       RETURNING id`,
      [`probe-kds-${Date.now()}`]
    );
    const fsOrdRes = await client.query<{ id: string; order_number: string }>(
      `INSERT INTO orders (order_number, store_id, customer_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary)
       VALUES ($1, $2, $3, 'Test KDS Cancel', '04140000000', 'CONFIRMED', 'PICKUP', 15.00, 15.00)
       RETURNING id, order_number`,
      [`R305-KDS-${Date.now()}`, fsStoreRes.rows[0].id, fsCustRes.rows[0]?.id]
    );
    const ktRes = await client.query<{ id: string }>(
      `INSERT INTO fs_kitchen_tickets (store_id, order_id, status) VALUES ($1, $2, 'FIRED') RETURNING id`,
      [fsStoreRes.rows[0].id, fsOrdRes.rows[0].id]
    );
    await client.query(
      `INSERT INTO fs_kitchen_ticket_items (kitchen_ticket_id, order_item_id, product_name, quantity, status)
       VALUES ($1, $2, 'Item KDS', 1, 'PENDING')`,
      [ktRes.rows[0].id, fsProdRes.rows[0].id]
    );
    await cancelOrderInventoryAndDocsInTx(client, {
      schemaName: 'tenant_machatexmex',
      orderId: fsOrdRes.rows[0].id,
      orderNumber: fsOrdRes.rows[0].order_number,
      staffId: null,
      voidDocuments: false,
    });
    const ktAfter = await client.query<{ status: string }>(`SELECT status FROM fs_kitchen_tickets WHERE order_id = $1`, [fsOrdRes.rows[0].id]);
    assert.equal(ktAfter.rows[0].status, 'VOIDED');
    const ktiAfter = await client.query<{ status: string }>(
      `SELECT status FROM fs_kitchen_ticket_items WHERE kitchen_ticket_id = $1`,
      [ktRes.rows[0].id]
    );
    assert.equal(ktiAfter.rows[0].status, 'VOIDED');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }

  const orderRouteSrc = readApp('app/api/admin/[slug]/orders/[id]/route.ts');
  assert.match(
    orderRouteSrc,
    /if \(resultingOrderStatus === 'CANCELLED'\)\s*\{\s*invalidateTenantCache\(slug,\s*'overlay',\s*'immediate',\s*orderStoreId\)/
  );
});

test('R3-06 Anti-Deadlock Pool (max=2), timeouts en lib/db.ts y liberación previa en reports/export', async () => {
  const { withTenantDb } = await import('@/lib/db');
  const { resolveOperationalStoreId } = await import('@/lib/auth/tenant-guard');

  const smallPool = new Pool({ connectionString: MASTER_DB_URL, max: 2 });
  const fakeCtx = {
    tenant: { id: '00000000-0000-4000-8000-000000000001', slug: 'homedeluxe2026', db_schema_name: 'tenant_homedeluxe2026' },
    staff: { id: '00000000-0000-4000-8000-000000000002', role: 'CASHIER', assigned_store_id: null, accessible_store_ids: [] },
    staffProfileId: '00000000-0000-4000-8000-000000000002',
    activePlugins: [],
    isSuperAdmin: false,
  } as unknown as Parameters<typeof resolveOperationalStoreId>[0];

  try {
    const start = Date.now();
    const results = await Promise.all([
      withTenantDb(
        'tenant_homedeluxe2026',
        null,
        async (client) => {
          const storeId = await resolveOperationalStoreId(fakeCtx, null, { client });
          const lt = await client.query<{ lock_timeout: string }>('SHOW lock_timeout');
          const it = await client.query<{ idle_in_transaction_session_timeout: string }>(
            'SHOW idle_in_transaction_session_timeout'
          );
          return {
            storeId,
            lockTimeout: lt.rows[0].lock_timeout,
            idleTimeout: it.rows[0].idle_in_transaction_session_timeout,
          };
        },
        { dbPool: smallPool }
      ),
      withTenantDb(
        'tenant_homedeluxe2026',
        null,
        async (client) => ({
          storeId: await resolveOperationalStoreId(fakeCtx, null, { client }),
          lockTimeout: '5s',
          idleTimeout: '30s',
        }),
        { dbPool: smallPool }
      ),
    ]);
    assert.ok(Date.now() - start < 3000, 'Pool max=2 no debe entrar en deadlock');
    assert.ok(results[0].storeId);
    assert.equal(results[0].lockTimeout, '5s');
    assert.equal(results[0].idleTimeout, '30s');
  } finally {
    await smallPool.end();
  }

  const exportSrc = readApp('app/api/admin/[slug]/reports/export/route.ts');
  assert.equal(exportSrc.includes('const chunks: Uint8Array[]'), false, 'reports/export no debe bufferizar todo el CSV en memoria');
  assert.match(exportSrc, /new ReadableStream<Uint8Array>\(/);
  assert.match(exportSrc, /async pull\(controller\)/);
  assert.match(exportSrc, /async cancel\(\)/);
  assert.match(exportSrc, /request\.signal\?\.addEventListener\('abort'/);
  assert.match(exportSrc, /acquireExportSlot\(/);
});

test('R3-07 Contratos UX R2-26, ConfirmDialog destructivos y PwaRegister oculto en /admin y /pos', () => {
  const cxcPayModal = readApp('app/t/[slug]/(admin)/admin/cxc/modals/payment-modal.tsx');
  assert.match(cxcPayModal, /if\s*\(receiptSuccess\)\s*onSuccess\(\)/);

  const ticketModal = readApp('app/t/[slug]/(admin)/admin/orders/[id]/order-thermal-ticket-modal.tsx');
  assert.match(ticketModal, /DELIVERY \/ ENVÍO/);
  assert.match(ticketModal, /ORDER_STATUS_META\[order\.status\]/);

  const brandingTab = readApp('app/t/[slug]/(admin)/admin/settings/settings-branding-tab.tsx');
  assert.equal((brandingTab.match(/form\.register\((['"]|field)/g) || []).filter((m) => m.includes('field')).length, 1);
  assert.equal(/type="color"[\s\S]{0,120}form\.register/.test(brandingTab), false);

  const sidebar = readApp('app/t/[slug]/(admin)/admin/orders/[id]/order-control-sidebar.tsx');
  assert.match(sidebar, /order\.delivery_type\s*!==\s*'DELIVERY'/);
  assert.match(sidebar, /setDriverIdOverride\(null\)/);

  const pmModalPath = 'app/t/[slug]/(admin)/admin/settings/payment-method-editor-modal.tsx';
  const pmModal = readApp(pmModalPath);
  assert.equal(pmModal.split(/\r?\n/).length <= 800, true, 'payment-method-editor-modal.tsx debe tener <= 800 líneas');
  assert.match(pmModal, /max-h-\[90dvh\]/);
  assert.equal(pmModal.includes('containerClassName="p-4 items-center"'), false);

  const floorPlan = readApp('app/t/[slug]/(admin)/admin/food-service/food-service-floor-plan.tsx');
  assert.match(floorPlan, /<ConfirmDialog/);
  assert.match(floorPlan, /toast\.error\(.*solicitar cuenta/);

  const tab86 = readApp('app/t/[slug]/(admin)/admin/food-service/food-service-86-tab.tsx');
  assert.match(tab86, /busyProductIds\.has\(/);

  const transfersPage = readApp('app/t/[slug]/(admin)/admin/transfers/page.tsx');
  assert.match(transfersPage, /<ConfirmDialog/);

  const pwaSrc = readApp('components/pwa-register.tsx');
  assert.match(pwaSrc, /\(admin\|pos\)/);
  assert.match(pwaSrc, /5\.5rem\+env\(safe-area-inset-bottom\)/);
  assert.match(pwaSrc, /min-w-11 min-h-11/);

  // Guardrail de tamaño de 043 intacto
  const m043Size = fs.statSync(path.join(REPO_ROOT, 'migrations/043_appointments_booking_plugin_v1.sql')).size;
  assert.equal(m043Size, 200066);
});
