import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('DAT-03: fallo CxC dentro de withTenantDb tras rpc_core_reconcile_offline_sales revierte orden y batch_hash', async () => {
  const { pool, withTenantDb } = await import('@/lib/db');

  const ref = `OFFLINE-DAT03-${Date.now().toString(36).toUpperCase()}`;
  const batchHash = `dat03hash-${Date.now()}-${Math.random().toString(36).slice(2)}`.padEnd(64, '0').slice(0, 64);

  const info = await pool.query<{ store_id: string; product_id: string; product_name: string; price_primary: string }>(
    `SELECT s.id AS store_id, p.id AS product_id, p.name AS product_name, p.price_primary
     FROM tenant_homedeluxe2026.stores s
     CROSS JOIN tenant_homedeluxe2026.products p
     WHERE s.is_active = true AND p.is_active = true
     LIMIT 1`
  );
  const { store_id, product_id, product_name, price_primary } = info.rows[0];
  const price = Number(price_primary || 10);

  await assert.rejects(
    () =>
      withTenantDb('tenant_homedeluxe2026', null, async (client) => {
        await client.query(`UPDATE products SET track_inventory = false WHERE id = $1`, [product_id]);
        const batch = [
          {
            order_source: 'POS_DESK',
            store_id,
            customer_name: 'Cliente SplitBrain',
            customer_phone: '04141234567',
            subtotal_primary: price,
            discount_primary: 0,
            tax_primary: 0,
            shipping_primary: 0,
            total_primary: price,
            exchange_rate_applied: 36.5,
            offline_ticket_ref: ref,
            is_offline_sale: true,
            payment: { method: 'CASH_USD', amount: price, currency: 'USD' },
            cxc_data: {
              account_type: 'DIRECT_CREDIT',
              document_type: 'COMMERCIAL_NOTE',
              down_payment_primary: 0,
              term_days: 15,
            },
            items: [
              {
                product_id,
                product_name,
                quantity: 1,
                unit_price_primary: price,
                total_price_primary: price,
              },
            ],
          },
        ];

        const rpcRes = await client.query<{ res: { reconciled_count: number } }>(
          `SELECT platform.rpc_core_reconcile_offline_sales('tenant_homedeluxe2026', $1::jsonb, $2, $3) AS res`,
          [JSON.stringify(batch), batchHash, store_id]
        );
        assert.equal(rpcRes.rows[0].res.reconciled_count, 1);

        // Simular fallo en el paso CxC dentro de la misma transacción
        throw new Error('SIMULATED_CXC_INSERT_FAILURE');
      }),
    /SIMULATED_CXC_INSERT_FAILURE/
  );

  // Verificar fuera de la TX que ni la orden ni offline_batches_processed sobrevivieron
  const orderCheck = await pool.query(
    `SELECT id FROM tenant_homedeluxe2026.orders WHERE offline_ticket_ref = $1`,
    [ref]
  );
  const hashCheck = await pool.query(
    `SELECT batch_hash FROM tenant_homedeluxe2026.offline_batches_processed WHERE batch_hash = $1`,
    [batchHash]
  );
  assert.equal(orderCheck.rowCount, 0);
  assert.equal(hashCheck.rowCount, 0);
});

test('DAT-03: rpc_cxc_record_payment bloquea tranche cross-account (404) y marca abono parcial $20/$50 como PARTIAL antes de SETTLED', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "tenant_homedeluxe2026", platform, public, pg_temp`);

    const cust = await client.query<{ id: string }>(
      `INSERT INTO customers (name, phone) VALUES ('Deudor DAT03', '04149998877') RETURNING id`
    );
    const custId = cust.rows[0].id;

    const acc1Res = await client.query<{ id: string }>(
      `INSERT INTO cxc_accounts (
         account_number, customer_id, account_type, original_amount_primary, down_payment_primary,
         financed_amount_primary, balance_primary, total_paid_primary, term_days, due_date, status
       ) VALUES ('CXC-DAT03-1', $1, 'BNPL_FINANCING', 100.00, 0.00, 100.00, 100.00, 0.00, 30, CURRENT_DATE + 30, 'CURRENT')
       RETURNING id`,
      [custId]
    );
    const acc1Id = acc1Res.rows[0].id;

    const acc2Res = await client.query<{ id: string }>(
      `INSERT INTO cxc_accounts (
         account_number, customer_id, account_type, original_amount_primary, down_payment_primary,
         financed_amount_primary, balance_primary, total_paid_primary, term_days, due_date, status
       ) VALUES ('CXC-DAT03-2', $1, 'BNPL_FINANCING', 80.00, 0.00, 80.00, 80.00, 0.00, 30, CURRENT_DATE + 30, 'CURRENT')
       RETURNING id`,
      [custId]
    );
    const acc2Id = acc2Res.rows[0].id;

    const tr1Res = await client.query<{ id: string }>(
      `INSERT INTO cxc_financing_tranches (
         account_id, tranche_number, tranche_name, expected_amount_primary, expected_date, status
       ) VALUES ($1, 1, 'Cuota 1', 50.00, CURRENT_DATE + 14, 'PENDING') RETURNING id`,
      [acc1Id]
    );
    const tr1Id = tr1Res.rows[0].id;

    const tr2Res = await client.query<{ id: string }>(
      `INSERT INTO cxc_financing_tranches (
         account_id, tranche_number, tranche_name, expected_amount_primary, expected_date, status
       ) VALUES ($1, 1, 'Cuota 1 Acc2', 50.00, CURRENT_DATE + 14, 'PENDING') RETURNING id`,
      [acc2Id]
    );
    const tr2Id = tr2Res.rows[0].id;

    // 1. Intento cross-account: pagar acc1 usando tranche de acc2 -> CXC_TRANCHE_NOT_FOUND
    await client.query('SAVEPOINT sp_cross');
    await assert.rejects(
      () =>
        client.query(`SELECT platform.rpc_cxc_record_payment('tenant_homedeluxe2026', $1::jsonb, NULL)`, [
          JSON.stringify({
            account_id: acc1Id,
            tranche_id: tr2Id,
            amount_primary: 20,
            payment_method: 'CASH_USD',
          }),
        ]),
      /CXC_TRANCHE_NOT_FOUND/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_cross');
    await client.query('RELEASE SAVEPOINT sp_cross');

    const checkAcc2 = await client.query<{ status: string; settled_amount_primary: string }>(
      `SELECT status, settled_amount_primary FROM cxc_financing_tranches WHERE id = $1`,
      [tr2Id]
    );
    assert.equal(checkAcc2.rows[0].status, 'PENDING');
    assert.equal(Number(checkAcc2.rows[0].settled_amount_primary), 0);

    // 2. Abono parcial de $20 sobre cuota de $50 -> PARTIAL (jamás SETTLED)
    const payPartial = await client.query<{
      res: {
        balance_after_primary: number;
        tranche: { status: string; settled_amount_primary: number; expected_amount_primary: number };
      };
    }>(`SELECT platform.rpc_cxc_record_payment('tenant_homedeluxe2026', $1::jsonb, NULL) AS res`, [
      JSON.stringify({
        account_id: acc1Id,
        tranche_id: tr1Id,
        amount_primary: 20,
        payment_method: 'CASH_USD',
        reference: 'ABONO-PARCIAL-1',
      }),
    ]);

    assert.equal(payPartial.rows[0].res.balance_after_primary, 80);
    assert.equal(payPartial.rows[0].res.tranche.status, 'PARTIAL');
    assert.equal(Number(payPartial.rows[0].res.tranche.settled_amount_primary), 20);

    // 3. Segundo abono de $30 completa la cuota -> SETTLED
    const payRest = await client.query<{
      res: {
        balance_after_primary: number;
        tranche: { status: string; settled_amount_primary: number };
      };
    }>(`SELECT platform.rpc_cxc_record_payment('tenant_homedeluxe2026', $1::jsonb, NULL) AS res`, [
      JSON.stringify({
        account_id: acc1Id,
        tranche_id: tr1Id,
        amount_primary: 30,
        payment_method: 'CASH_USD',
        reference: 'LIQ-TOTAL-2',
      }),
    ]);

    assert.equal(payRest.rows[0].res.balance_after_primary, 50);
    assert.equal(payRest.rows[0].res.tranche.status, 'SETTLED');
    assert.equal(Number(payRest.rows[0].res.tranche.settled_amount_primary), 50);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});
