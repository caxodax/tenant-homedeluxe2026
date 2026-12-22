import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-oleada1-test-key';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const WORKSPACE_ROOT = path.resolve(APP_ROOT, '..');
const SCHEMA_SM = 'tenant_shopmarket';
const SCHEMA_HD = 'tenant_homedeluxe2026';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('OLEADA-1 (FISC-BUG-01 & Runner 04): consulta EDI válida y 04_MULTI_TENANT_MIGRATION_RUNNER sincronizado con 01', async () => {
  const { pool } = await import('@/lib/db');
  const docsRouteSrc = fs.readFileSync(
    path.join(APP_ROOT, 'app/api/tenant/[slug]/fiscal/documents/route.ts'),
    'utf8'
  );
  assert.doesNotMatch(docsRouteSrc, /\bexternal_id\b|\bcufe\b/);
  assert.match(docsRouteSrc, /\bexternal_uuid\b/);
  assert.match(docsRouteSrc, /\bassigned_control_code\b/);

  const client = await pool.connect();
  try {
    await client.query(`SET search_path TO "${SCHEMA_HD}", platform, public, pg_temp`);
    const res = await client.query(
      `SELECT id, entity_type, entity_id, action, status, attempt_count, next_retry_at,
              external_uuid, assigned_control_code, qr_verification_url, signed_pdf_r2_key,
              error_code, last_error, created_at, updated_at
       FROM edi_dispatches
       WHERE entity_type = 'DOCUMENT'
       LIMIT 1`
    );
    assert.ok(Array.isArray(res.rows));
  } finally {
    client.release();
  }

  const runnerSrc = fs.readFileSync(path.join(WORKSPACE_ROOT, '04_MULTI_TENANT_MIGRATION_RUNNER.sql'), 'utf8');
  assert.match(runnerSrc, /bcv_sync_requests/);
  assert.match(runnerSrc, /pg_advisory_xact_lock\(hashtext\('tenant_mig:' \|\| v_schema\)\)/);
  assert.match(runnerSrc, /platform\.rpc_provision_tenant_role\(v_schema, NULL\)/);
  assert.match(runnerSrc, /FROM marketos_tenant_runtime/);
});

test('OLEADA-1 (Multimoneda/Turnos/Monomoneda/InitialStock): tasas <1, CASH_EUR sin drift, monomoneda=0 e INITIAL_STOCK (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${SCHEMA_SM}", platform, public, pg_temp`);

    const storeRes = await client.query<{ id: string }>(`SELECT id FROM stores WHERE is_active = true LIMIT 1`);
    const storeId = storeRes.rows[0].id;
    const staffRes = await client.query<{ id: string; full_name: string }>(
      `SELECT id, full_name FROM staff_profiles WHERE is_active = true LIMIT 1`
    );
    const staff = staffRes.rows[0];

    const regRes = await client.query<{ id: string }>(
      `INSERT INTO cash_registers (store_id, name, code, is_active)
       VALUES ($1, 'Caja Oleada1', $2, true) RETURNING id`,
      [storeId, `OL1-${Date.now()}`]
    );
    const regId = regRes.rows[0].id;

    // 1. CASH_EUR en USD/VES guarda cross-rate EUR/USD y no sufre drift si cambia exchange_rate_history
    await client.query(
      `UPDATE settings SET primary_currency = 'USD', secondary_currency = 'VES', exchange_rate = 500.0000 WHERE key = 'general'`
    );
    await client.query(
      `INSERT INTO exchange_rate_history (date_rate, rate_ves_usd, rate_eur_usd, source)
       VALUES (CURRENT_DATE + 5, 500.0000, 550.0000, 'TEST')
       ON CONFLICT (date_rate) DO UPDATE SET rate_ves_usd = 500.0000, rate_eur_usd = 550.0000`
    );

    const shiftEurRes = await client.query<{ id: string }>(
      `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary)
       VALUES ($1, $2, $3, 'OPEN', 0, 0) RETURNING id`,
      [regId, staff.id, staff.full_name]
    );
    const shiftEurId = shiftEurRes.rows[0].id;

    // Producto con stock 10 sin fila de inventario en segunda sucursal nueva -> INITIAL_STOCK en Kardex
    const store2Res = await client.query<{ id: string }>(
      `INSERT INTO stores (name, code, address, is_active) VALUES ('Sede OL1', $1, 'Dir OL1', true) RETURNING id`,
      [`SEDE-OL1-${Date.now()}`]
    );
    const store2Id = store2Res.rows[0].id;
    const prodRes = await client.query<{ id: string; name: string }>(
      `INSERT INTO products (name, slug, price_primary, cost_price, track_inventory, current_stock, is_active)
       VALUES ('Prod OL1', $1, 11.00, 5.00, true, 10.000, true) RETURNING id, name`,
      [`prod-ol1-${Date.now()}`]
    );
    const prod = prodRes.rows[0];

    const eurOrderRes = await client.query<{ res: { order_id: string; order_number: string } }>(
      `SELECT platform.rpc_core_create_order($1, $2::jsonb) AS res`,
      [
        SCHEMA_SM,
        JSON.stringify({
          store_id: store2Id,
          shift_id: shiftEurId,
          delivery_type: 'POS_DESK',
          order_source: 'POS_DESK',
          customer_name: 'Cliente EUR',
          subtotal_primary: 11.00,
          total_primary: 11.00,
          total_secondary: 5500.00,
          exchange_rate_applied: 500.0000,
          items: [
            {
              product_id: prod.id,
              product_name: prod.name,
              quantity: 1,
              unit_price_primary: 11.00,
              total_price_primary: 11.00,
            },
          ],
          payment: {
            method: 'CASH_EUR',
            amount: 10.00,
            currency: 'EUR',
          },
        }),
      ]
    );
    const eurOrdId = eurOrderRes.rows[0].res.order_id;
    const eurPayRes = await client.query<{ exchange_rate: string }>(
      `SELECT exchange_rate FROM payments WHERE order_id = $1 LIMIT 1`,
      [eurOrdId]
    );
    assert.equal(Number(eurPayRes.rows[0].exchange_rate), 1.1);

    // Verificar INITIAL_STOCK automático al inicializar inventario en store2
    const driftRes = await client.query<{ diff: string }>(
      `SELECT (inv.quantity - COALESCE(SUM(im.quantity_change), 0))::text AS diff
       FROM inventory inv
       LEFT JOIN inventory_movements im
         ON im.store_id = inv.store_id AND im.product_id = inv.product_id AND im.variant_id IS NOT DISTINCT FROM inv.variant_id
       WHERE inv.store_id = $1 AND inv.product_id = $2
       GROUP BY inv.quantity`,
      [store2Id, prod.id]
    );
    assert.equal(Number(driftRes.rows[0].diff), 0);

    // Cambiar BCV drásticamente: el turno debe conservar 10 * 1.10 = 11.00 USD
    await client.query(
      `UPDATE exchange_rate_history SET rate_ves_usd = 900.0000, rate_eur_usd = 990.0000 WHERE date_rate = CURRENT_DATE + 5`
    );
    const expEur = await client.query<{ res: { totalCollectedPrimary: number } }>(
      `SELECT platform.rpc_core_compute_shift_expected($1, $2) AS res`,
      [SCHEMA_SM, shiftEurId]
    );
    assert.equal(Number(expEur.rows[0].res.totalCollectedPrimary), 11);

    // 2. Comercio VES primario con tasa < 1 (0.0020 USD/VES)
    await client.query(
      `UPDATE settings SET primary_currency = 'VES', secondary_currency = 'USD', exchange_rate = 0.0010 WHERE key = 'general'`
    );
    const reg2Id = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_registers (store_id, name, code, is_active)
         VALUES ($1, 'Caja Oleada1 VES', $2, true) RETURNING id`,
        [storeId, `OL1V-${Date.now()}`]
      )
    ).rows[0].id;
    const shiftVesRes = await client.query<{ id: string }>(
      `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary)
       VALUES ($1, $2, $3, 'OPEN', 0, 0) RETURNING id`,
      [reg2Id, staff.id, staff.full_name]
    );
    const shiftVesId = shiftVesRes.rows[0].id;
    const vesOrdId = (
      await client.query<{ id: string }>(
        `INSERT INTO orders (
           order_number, store_id, customer_name, customer_phone, status, delivery_type,
           subtotal_primary, total_primary, total_secondary, exchange_rate_applied, shift_id
         ) VALUES ($1, $2, 'Cliente VES', '04140000000', 'DELIVERED', 'POS_DESK', 5000.00, 5000.00, 10.00, 0.0020, $3)
         RETURNING id`,
        [`ORD-VES-${Date.now()}`, storeId, shiftVesId]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO payments (order_id, method, amount, currency, exchange_rate, status)
       VALUES ($1, 'CASH_USD', 10.00, 'USD', 0.0020, 'VERIFIED')`,
      [vesOrdId]
    );
    const expVes = await client.query<{ res: { totalCollectedPrimary: number } }>(
      `SELECT platform.rpc_core_compute_shift_expected($1, $2) AS res`,
      [SCHEMA_SM, shiftVesId]
    );
    // 10 USD / 0.0020 = 5000 VES (no 10 / 0.0010 = 10000 fallback)
    assert.equal(Number(expVes.rows[0].res.totalCollectedPrimary), 5000);

    // 3. Monomoneda mantiene total_secondary = 0.00
    await client.query(
      `UPDATE settings SET primary_currency = 'USD', secondary_currency = 'USD', exchange_rate = 500.0000 WHERE key = 'general'`
    );
    const monoRes = await client.query<{ res: { total_secondary: number } }>(
      `SELECT platform.rpc_core_create_order($1, $2::jsonb) AS res`,
      [
        SCHEMA_SM,
        JSON.stringify({
          store_id: store2Id,
          delivery_type: 'POS_DESK',
          order_source: 'POS_DESK',
          customer_name: 'Cliente Mono',
          subtotal_primary: 11.00,
          total_primary: 11.00,
          total_secondary: 0.00,
          exchange_rate_applied: 500.0000,
          items: [
            {
              product_id: prod.id,
              product_name: prod.name,
              quantity: 1,
              unit_price_primary: 11.00,
              total_price_primary: 11.00,
            },
          ],
          payment: { method: 'CASH_USD', amount: 11.00, currency: 'USD' },
        }),
      ]
    );
    assert.equal(Number(monoRes.rows[0].res.total_secondary), 0);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('OLEADA-1 (Tesorería EUR, Retenciones Tranches, Cancelación Recetas) (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const { cancelOrderInventoryAndDocsInTx } = await import('@/lib/orders/cancel-order');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${SCHEMA_SM}", platform, public, pg_temp`);

    // 1. _fn_convert_to_account_currency lanza CROSS_RATE_MISSING para EUR sin tasa cruzada
    await client.query('SAVEPOINT sp_fn_conv_eur');
    await assert.rejects(
      () =>
        client.query(
          `SELECT platform._fn_convert_to_account_currency(100.00, 100.00, 'USD', 'EUR', 'USD', 500.00)`
        ),
      /CROSS_RATE_MISSING/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_fn_conv_eur');
    await client.query('RELEASE SAVEPOINT sp_fn_conv_eur');

    // 2. rpc_treasury_confirm_transfer con discrepancia hacia cuenta EUR usa cross-rate BCV
    const storeId = (await client.query<{ id: string }>(`SELECT id FROM stores WHERE is_active = true LIMIT 1`)).rows[0].id;
    const staffId = (await client.query<{ id: string }>(`SELECT id FROM staff_profiles WHERE is_active = true LIMIT 1`)).rows[0].id;
    await client.query(
      `INSERT INTO exchange_rate_history (date_rate, rate_ves_usd, rate_eur_usd, source)
       VALUES (CURRENT_DATE + 6, 500.0000, 550.0000, 'TEST')
       ON CONFLICT (date_rate) DO UPDATE SET rate_ves_usd = 500.0000, rate_eur_usd = 550.0000`
    );
    const srcAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_payment_accounts (name, type, account_scope, currency, store_id, is_active, current_balance_original, current_balance_primary)
         VALUES ('Caja USD OL1', 'CASH', 'STORE_PETTY_CASH', 'USD', $1, true, 1000, 1000) RETURNING id`,
        [storeId]
      )
    ).rows[0].id;
    const dstAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_payment_accounts (name, type, account_scope, currency, store_id, is_active, current_balance_original, current_balance_primary)
         VALUES ('Bóveda EUR OL1', 'CASH', 'STORE_SAFE_VAULT', 'EUR', $1, true, 0, 0) RETURNING id`,
        [storeId]
      )
    ).rows[0].id;
    const txId = (
      await client.query<{ id: string }>(
        `INSERT INTO treasury_internal_transfers (
           transfer_number, transfer_kind, source_account_id, destination_account_id,
           sent_amount_original, sent_amount_primary, sent_currency, received_currency,
           exchange_rate_applied, status, created_by
         ) VALUES ($1, 'VAULT_TO_VAULT', $2, $3, 110.00, 110.00, 'USD', 'EUR', 500.0000, 'IN_TRANSIT', $4)
         RETURNING id`,
        [`TX-EUR-${Date.now()}`, srcAccId, dstAccId, staffId]
      )
    ).rows[0].id;
    await client.query(
      `SELECT platform.rpc_treasury_confirm_transfer($1, $2, 90.00, 99.00, $3, 'Test EUR shortage')`,
      [SCHEMA_SM, txId, staffId]
    );
    const shortageRow = await client.query<{ delta_original: string; delta_primary: string }>(
      `SELECT delta_original, delta_primary FROM treasury_account_ledger
       WHERE reference_id = $1 AND entry_type = 'CUSTODY_SHORTAGE' LIMIT 1`,
      [txId]
    );
    // shortage_pri = 110 - 99 = 11 USD -> 11 * (500/550) = 10.00 EUR (no 11 * 500 = 5500!)
    assert.equal(Number(shortageRow.rows[0].delta_original), -10);

    // 3. Cancelación de pedido reversa fs_raw_materials y fs_consumption_log de forma idempotente
    const rawMatId = (
      await client.query<{ id: string }>(
        `INSERT INTO fs_raw_materials (name, unit, current_stock, cost_per_unit_primary, is_active)
         VALUES ('Harina OL1', 'KG', 20.000, 2.50, true) RETURNING id`
      )
    ).rows[0].id;
    const dishId = (
      await client.query<{ id: string }>(
        `INSERT INTO products (name, slug, price_primary, track_inventory, is_active)
         VALUES ('Pizza OL1', $1, 15.00, false, true) RETURNING id`,
        [`pizza-ol1-${Date.now()}`]
      )
    ).rows[0].id;
    const recId = (
      await client.query<{ id: string }>(
        `INSERT INTO fs_recipes (product_id, name, yield_portions, is_active)
         VALUES ($1, 'Receta OL1', 1.0, true) RETURNING id`,
        [dishId]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO fs_recipe_items (recipe_id, raw_material_id, quantity, waste_pct)
       VALUES ($1, $2, 1.5000, 0)`,
      [recId, rawMatId]
    );
    const ordNum = `ORD-REC-${Date.now()}`;
    const fsOrdId = (
      await client.query<{ id: string }>(
        `INSERT INTO orders (
           order_number, store_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary, exchange_rate_applied
         ) VALUES ($1, $2, 'Cliente FS', '04140000000', 'CREATED', 'POS_DESK', 30.00, 30.00, 1.0000) RETURNING id`,
        [ordNum, storeId]
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price_primary, total_price_primary)
       VALUES ($1, $2, 'Pizza OL1', 2.000, 15.00, 30.00)`,
      [fsOrdId, dishId]
    );
    const afterConsume = await client.query<{ current_stock: string }>(
      `SELECT current_stock FROM fs_raw_materials WHERE id = $1`,
      [rawMatId]
    );
    assert.equal(Number(afterConsume.rows[0].current_stock), 17);

    await cancelOrderInventoryAndDocsInTx(client, {
      schemaName: SCHEMA_SM,
      orderId: fsOrdId,
      orderNumber: ordNum,
      staffId,
      voidDocuments: false,
    });
    const afterCancel = await client.query<{ current_stock: string }>(
      `SELECT current_stock FROM fs_raw_materials WHERE id = $1`,
      [rawMatId]
    );
    assert.equal(Number(afterCancel.rows[0].current_stock), 20);
    // Replay idempotente
    await cancelOrderInventoryAndDocsInTx(client, {
      schemaName: SCHEMA_SM,
      orderId: fsOrdId,
      orderNumber: ordNum,
      staffId,
      voidDocuments: false,
    });
    const afterReplay = await client.query<{ current_stock: string }>(
      `SELECT current_stock FROM fs_raw_materials WHERE id = $1`,
      [rawMatId]
    );
    assert.equal(Number(afterReplay.rows[0].current_stock), 20);

    // 4. Retención INBOUND_SALE en rpc_core_record_withholding amortiza cxc_financing_tranches
    await client.query(`SET LOCAL search_path TO "${SCHEMA_HD}", platform, public, pg_temp`);
    const hdStoreId = (await client.query<{ id: string }>(`SELECT id FROM stores WHERE is_active = true LIMIT 1`)).rows[0].id;
    const hdStaffId = (await client.query<{ id: string }>(`SELECT id FROM staff_profiles WHERE is_active = true LIMIT 1`)).rows[0].id;
    const hdCustId = (await client.query<{ id: string }>(`SELECT id FROM customers LIMIT 1`)).rows[0].id;
    const whtOrdId = (
      await client.query<{ id: string }>(
        `INSERT INTO orders (
           order_number, store_id, customer_id, customer_name, customer_phone, status, delivery_type, subtotal_primary, total_primary, exchange_rate_applied
         ) VALUES ($1, $2, $3, 'Cliente WHT', '04140000000', 'DELIVERED', 'POS_DESK', 100.00, 116.00, 50.0000) RETURNING id`,
        [`ORD-WHT-${Date.now()}`, hdStoreId, hdCustId]
      )
    ).rows[0].id;
    const docSeriesRes = await client.query<{ id: string }>(
      `SELECT id FROM document_series WHERE document_type = 'INVOICE' AND is_active = true LIMIT 1`
    );
    const seriesId = docSeriesRes.rows[0]?.id;
    if (seriesId) {
      const docSeq = 990000 + (Date.now() % 9000);
      const docId = (
        await client.query<{ id: string }>(
          `INSERT INTO commercial_documents (
             store_id, series_id, document_type, direction, sequence_number, document_number, status,
             issue_date, party_name, party_tax_id_number, currency, exchange_rate_applied,
             subtotal_taxable_primary, line_tax_total_primary, total_primary,
             subtotal_taxable_secondary, line_tax_total_secondary, total_secondary,
             source_order_id
           ) VALUES (
             $1, $2, 'INVOICE', 'SALE', $3, $4, 'ISSUED',
             CURRENT_DATE, 'Cliente WHT', 'J999999999', 'USD', 50.0000,
             100.00, 16.00, 116.00,
             5000.00, 800.00, 5800.00,
             $5
           ) RETURNING id`,
          [hdStoreId, seriesId, docSeq, `F-OL1-${docSeq}`, whtOrdId]
        )
      ).rows[0].id;
      const cxcAccId = (
        await client.query<{ id: string }>(
          `INSERT INTO cxc_accounts (
             account_number, order_id, customer_id,
             original_amount_primary, financed_amount_primary, balance_primary,
             original_amount_usd, financed_amount_usd, balance_usd,
             issue_date, due_date, status
           ) VALUES (
             $1, $2, $3,
             116.00, 116.00, 116.00, 116.00, 116.00, 116.00,
             CURRENT_DATE, CURRENT_DATE + 30, 'CURRENT'
           ) RETURNING id`,
          [`CXC-OL1-${Date.now()}`, whtOrdId, hdCustId]
        )
      ).rows[0].id;
      const tr1Id = (
        await client.query<{ id: string }>(
          `INSERT INTO cxc_financing_tranches (account_id, tranche_number, tranche_name, expected_amount_primary, expected_amount_usd, expected_date)
           VALUES ($1, 1, 'Cuota 1', 10.00, 10.00, CURRENT_DATE + 7) RETURNING id`,
          [cxcAccId]
        )
      ).rows[0].id;
      const tr2Id = (
        await client.query<{ id: string }>(
          `INSERT INTO cxc_financing_tranches (account_id, tranche_number, tranche_name, expected_amount_primary, expected_amount_usd, expected_date)
           VALUES ($1, 2, 'Cuota 2', 10.00, 10.00, CURRENT_DATE + 14) RETURNING id`,
          [cxcAccId]
        )
      ).rows[0].id;

      await client.query(
        `SELECT platform.rpc_core_record_withholding($1, $2::jsonb, $3)`,
        [
          SCHEMA_HD,
          JSON.stringify({
            direction: 'INBOUND_SALE',
            tax_category: 'INDIRECT_TAX',
            certificate_number: `WHT-OL1-${Date.now()}`,
            party_name: 'Cliente WHT',
            party_tax_id_number: 'J999999999',
            lines: [
              {
                document_id: docId,
                order_id: whtOrdId,
                withholding_rate_percent: 75,
                taxable_base_primary: 16.00, // 75% de 16 = 12.00
              },
            ],
          }),
          hdStaffId,
        ]
      );

      const trCheck = await client.query<{ id: string; status: string; settled_amount_primary: string }>(
        `SELECT id, status, settled_amount_primary FROM cxc_financing_tranches WHERE id IN ($1, $2) ORDER BY tranche_number ASC`,
        [tr1Id, tr2Id]
      );
      assert.equal(trCheck.rows[0].status, 'SETTLED');
      assert.equal(Number(trCheck.rows[0].settled_amount_primary), 10);
      assert.equal(trCheck.rows[1].status, 'PARTIAL');
      assert.equal(Number(trCheck.rows[1].settled_amount_primary), 2);
    }
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('OLEADA-1 (POS Sync): canOverridePrices recalcula impuestos/tasa y lote pre-fallido no aborta shift_movements_batch', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { POST: posSyncPost } = await import('@/app/api/pos/sync/route');

  const storeRes = await pool.query<{ id: string }>(
    `SELECT id FROM "${SCHEMA_HD}".stores WHERE is_active = true LIMIT 1`
  );
  const storeId = storeRes.rows[0].id;
  const settRes = await pool.query<{ exchange_rate: string }>(
    `SELECT COALESCE(NULLIF(exchange_rate, 0), 1.0000) AS exchange_rate FROM "${SCHEMA_HD}".settings WHERE key = 'general' LIMIT 1`
  );
  const serverRate = Math.max(Number(settRes.rows[0].exchange_rate || 1), 0.0001);

  const prodId = (
    await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".products (name, slug, price_primary, track_inventory, is_active, is_tax_exempt)
       VALUES ('Prod Sync OL1', $1, 100.00, false, true, false) RETURNING id`,
      [`prod-sync-ol1-${Date.now()}`]
    )
  ).rows[0].id;

  const ownerId = (
    await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".staff_profiles (full_name, email, role, is_active, assigned_store_id)
       VALUES ('Owner Sync OL1', $1, 'OWNER', true, $2) RETURNING id`,
      [`owner-ol1-${Date.now()}@test.local`, storeId]
    )
  ).rows[0].id;

  const regId = (
    await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".cash_registers (store_id, name, code, is_active)
       VALUES ($1, 'Reg OL1 Sync', $2, true) RETURNING id`,
      [storeId, `OL1S-${Date.now()}`]
    )
  ).rows[0].id;

  const shiftId = (
    await pool.query<{ id: string }>(
      `INSERT INTO "${SCHEMA_HD}".cash_shifts (register_id, cashier_id, cashier_name, status, opening_balance_primary, opening_balance_secondary)
       VALUES ($1, $2, 'Owner Sync OL1', 'OPEN', 0, 0) RETURNING id`,
      [regId, ownerId]
    )
  ).rows[0].id;

  const cookie = `${STAFF_SESSION_COOKIE}=${createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: ownerId,
    tenantSlug: 'homedeluxe2026',
    schemaName: SCHEMA_HD,
    role: 'OWNER',
    email: 'owner-ol1@test.local',
    fullName: 'Owner Sync OL1',
    ver: 1,
  })}`;

  const refOk = `OFF-OL1-OVR-${Date.now()}`;
  const hashOk = crypto.randomBytes(32).toString('hex');
  const movId = crypto.randomUUID();

  try {
    // 1. OWNER envía precio custom=50 pero tasa=0.01 y tax=0 en INVOICE -> conserva precio=50 pero recalcula tasa del servidor e impuestos
    const resOvr = await withNextRequestCookies(cookie, () =>
      posSyncPost(
        new NextRequest('http://localhost/api/pos/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            batch_hash: hashOk,
            sales_batch: [
              {
                store_id: storeId,
                customer_name: 'Cliente Override',
                offline_ticket_ref: refOk,
                is_offline_sale: true,
                fiscal_document_type: 'INVOICE',
                subtotal_primary: 50,
                tax_primary: 0,
                total_primary: 50,
                exchange_rate_applied: 0.01,
                payment: { method: 'CARD', amount: 1, currency: 'USD' },
                items: [
                  {
                    product_id: prodId,
                    product_name: 'Prod Sync OL1',
                    quantity: 1,
                    unit_price_primary: 50,
                    total_price_primary: 50,
                  },
                ],
              },
            ],
          }),
        })
      )
    );
    const resOvrBody = await resOvr.clone().json().catch(() => ({}));
    assert.equal(resOvr.status, 200, `Unexpected status ${resOvr.status}: ${JSON.stringify(resOvrBody)}`);
    const ordOvr = (
      await pool.query<{ subtotal_primary: string; exchange_rate_applied: string; total_primary: string }>(
        `SELECT subtotal_primary, exchange_rate_applied, total_primary FROM "${SCHEMA_HD}".orders WHERE offline_ticket_ref = $1 LIMIT 1`,
        [refOk]
      )
    ).rows[0];
    assert.equal(Number(ordOvr.subtotal_primary), 50);
    assert.equal(Number(ordOvr.exchange_rate_applied), serverRate);
    assert.ok(Number(ordOvr.total_primary) >= 50);

    // 2. Lote 100% pre-fallido + shift_movements_batch -> ejecuta el movimiento y retorna details
    const badRef = `OFF-OL1-BAD-${Date.now()}`;
    const badHash = crypto.randomBytes(32).toString('hex');
    const resCombined = await withNextRequestCookies(cookie, () =>
      posSyncPost(
        new NextRequest('http://localhost/api/pos/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            tenant_slug: 'homedeluxe2026',
            batch_hash: badHash,
            sales_batch: [
              {
                store_id: storeId,
                customer_name: 'Cliente Bad',
                offline_ticket_ref: badRef,
                is_offline_sale: true,
                quote_id: crypto.randomUUID(),
                subtotal_primary: 10,
                total_primary: 10,
                exchange_rate_applied: serverRate,
                payment: { method: 'CASH_USD', amount: 10, currency: 'USD' },
                items: [{ product_id: prodId, product_name: 'Prod Sync OL1', quantity: 1, unit_price_primary: 10 }],
              },
            ],
            shift_movements_batch: [
              {
                client_movement_id: movId,
                shift_id: shiftId,
                movement_type: 'CASH_IN',
                method: 'CASH_USD',
                currency: 'USD',
                amount_original: 5,
                reason_category: 'TEST',
                notes: 'Ingreso de prueba Oleada 1',
              },
            ],
          }),
        })
      )
    );
    assert.equal(resCombined.status, 200);
    const combinedJson = (await resCombined.json()) as {
      success: boolean;
      failed_count: number;
      details: Array<{ offline_ref?: string; status?: string }>;
      shift_movements_results: Array<{ client_movement_id?: string; status?: string }>;
    };
    assert.equal(combinedJson.success, false);
    assert.equal(combinedJson.failed_count, 1);
    assert.equal(combinedJson.details[0]?.status, 'FAILED');
    assert.equal(combinedJson.shift_movements_results[0]?.client_movement_id, movId);
    assert.notEqual(combinedJson.shift_movements_results[0]?.status, 'FAILED');
  } finally {
    const ordIds = (
      await pool.query<{ id: string }>(`SELECT id FROM "${SCHEMA_HD}".orders WHERE offline_ticket_ref = $1`, [refOk])
    ).rows.map((r) => r.id);
    if (ordIds.length > 0) {
      await pool.query(`DELETE FROM "${SCHEMA_HD}".commercial_documents WHERE source_order_id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA_HD}".payments WHERE order_id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA_HD}".order_items WHERE order_id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
      await pool.query(`DELETE FROM "${SCHEMA_HD}".orders WHERE id = ANY($1::uuid[])`, [ordIds]).catch(() => {});
    }
    await pool.query(`DELETE FROM "${SCHEMA_HD}".cash_shift_movements WHERE client_movement_id = $1`, [movId]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA_HD}".offline_batches_processed WHERE batch_hash = $1`, [hashOk]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA_HD}".cash_shifts WHERE id = $1`, [shiftId]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA_HD}".cash_registers WHERE id = $1`, [regId]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA_HD}".products WHERE id = $1`, [prodId]).catch(() => {});
    await pool.query(`DELETE FROM "${SCHEMA_HD}".staff_profiles WHERE id = $1`, [ownerId]).catch(() => {});
  }
});
