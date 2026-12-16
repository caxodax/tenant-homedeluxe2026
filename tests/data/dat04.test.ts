import test from 'node:test';
import assert from 'node:assert/strict';
import { preserveHistoricalOrderAmounts } from '@/lib/orders/historical-amounts';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('DAT-04: rpc_cxp_pay_bill preserva 1000.00 VES exactos sin drift de céntimos y rechaza monto incoherente', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "tenant_homedeluxe2026", platform, public, pg_temp`);

    const supRes = await client.query<{ id: string }>(
      `SELECT id FROM cxp_suppliers LIMIT 1`
    );
    const supplierId = supRes.rows[0].id;

    const accRes = await client.query<{ id: string }>(
      `INSERT INTO cxp_payment_accounts (name, type, currency, is_active, track_running_balance, current_balance_original, current_balance_primary)
       VALUES ('Cuenta VES DAT04', 'BANK', 'VES', true, true, 5000.00, 137.17)
       RETURNING id`
    );
    const accountId = accRes.rows[0].id;

    const billRes = await client.query<{ id: string }>(
      `INSERT INTO cxp_bills (
         internal_number, supplier_id, due_date,
         total_primary, total_usd, balance_primary, balance_usd, status
       ) VALUES (
         'BILL-DAT04-VES', $1, CURRENT_DATE + 15,
         100.00, 100.00, 100.00, 100.00, 'OPEN'
       ) RETURNING id`,
      [supplierId]
    );
    const billId = billRes.rows[0].id;

    // 1000.00 VES @ 36.45 = 27.43 USD (si se recalculara 27.43 * 36.45 daría 999.82 VES -> -0.18 drift)
    const payRes = await client.query<{
      res: { success: boolean; payment_id: string; original_amount: number; amount_primary: number };
    }>(
      `SELECT platform.rpc_cxp_pay_bill(
         'tenant_homedeluxe2026', $1, $2, 27.43, 'VES', 36.45,
         NULL, NULL, 'Pago exacto VES', NULL, 1000.00
       ) AS res`,
      [billId, accountId]
    );

    assert.equal(payRes.rows[0].res.success, true);
    const paymentId = payRes.rows[0].res.payment_id;
    assert.equal(Number(payRes.rows[0].res.original_amount), 1000.0);

    const dbPay = await client.query<{ original_amount: string; amount_primary: string }>(
      `SELECT original_amount, amount_primary FROM cxp_payments WHERE id = $1`,
      [paymentId]
    );
    assert.equal(Number(dbPay.rows[0].original_amount), 1000.0);
    assert.equal(Number(dbPay.rows[0].amount_primary), 27.43);

    const dbLedger = await client.query<{ delta_original: string; delta_primary: string }>(
      `SELECT delta_original, delta_primary
       FROM treasury_account_ledger
       WHERE reference_type = 'cxp_payment' AND reference_id = $1`,
      [paymentId]
    );
    assert.equal(dbLedger.rowCount, 1);
    assert.equal(Number(dbLedger.rows[0].delta_original), -1000.0);
    assert.equal(Number(dbLedger.rows[0].delta_primary), -27.43);

    // Monto incoherente (> ±0.02 respecto a primary equivalente) debe fallar
    await client.query('SAVEPOINT sp_incoherent');
    await assert.rejects(
      () =>
        client.query(
          `SELECT platform.rpc_cxp_pay_bill(
             'tenant_homedeluxe2026', $1, $2, 27.43, 'VES', 36.45,
             NULL, NULL, 'Pago alterado', NULL, 1500.00
           ) AS res`,
          [billId, accountId]
        ),
      /no concuerda/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_incoherent');
    await client.query('RELEASE SAVEPOINT sp_incoherent');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('DAT-04: tenant con primary_currency = EUR pagando en VES conserva 1000.00 VES exactos y EUR como base', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "tenant_homedeluxe2026", platform, public, pg_temp`);

    await client.query(`UPDATE settings SET primary_currency = 'EUR' WHERE key = 'general'`);

    const supRes = await client.query<{ id: string }>(`SELECT id FROM cxp_suppliers LIMIT 1`);
    const supplierId = supRes.rows[0].id;

    const accRes = await client.query<{ id: string }>(
      `INSERT INTO cxp_payment_accounts (name, type, currency, is_active, track_running_balance, current_balance_original, current_balance_primary)
       VALUES ('Cuenta VES EUR-Base', 'BANK', 'VES', true, true, 5000.00, 125.00)
       RETURNING id`
    );
    const accountId = accRes.rows[0].id;

    const billRes = await client.query<{ id: string }>(
      `INSERT INTO cxp_bills (
         internal_number, supplier_id, due_date,
         total_primary, total_usd, balance_primary, balance_usd, status
       ) VALUES (
         'BILL-DAT04-EUR', $1, CURRENT_DATE + 15,
         100.00, 100.00, 100.00, 100.00, 'OPEN'
       ) RETURNING id`,
      [supplierId]
    );
    const billId = billRes.rows[0].id;

    const payRes = await client.query<{
      res: { success: boolean; payment_id: string; original_amount: number };
    }>(
      `SELECT platform.rpc_cxp_pay_bill(
         'tenant_homedeluxe2026', $1, $2, 25.00, 'VES', 40.00,
         NULL, NULL, 'Pago VES con base EUR', NULL, 1000.00
       ) AS res`,
      [billId, accountId]
    );
    const paymentId = payRes.rows[0].res.payment_id;

    const dbPay = await client.query<{ currency: string; original_amount: string; amount_primary: string }>(
      `SELECT currency, original_amount, amount_primary FROM cxp_payments WHERE id = $1`,
      [paymentId]
    );
    assert.equal(dbPay.rows[0].currency, 'VES');
    assert.equal(Number(dbPay.rows[0].original_amount), 1000.0);
    assert.equal(Number(dbPay.rows[0].amount_primary), 25.0);

    const dbLedger = await client.query<{ delta_original: string; delta_primary: string }>(
      `SELECT delta_original, delta_primary
       FROM treasury_account_ledger
       WHERE reference_type = 'cxp_payment' AND reference_id = $1`,
      [paymentId]
    );
    assert.equal(Number(dbLedger.rows[0].delta_original), -1000.0);
    assert.equal(Number(dbLedger.rows[0].delta_primary), -25.0);

    // Pago en moneda primaria EUR (1.00): 30.00 EUR sin rechazo ni hardcode USD
    const eurAcc = await client.query<{ id: string }>(
      `INSERT INTO cxp_payment_accounts (name, type, currency, is_active)
       VALUES ('Cuenta EUR Base', 'BANK', 'EUR', true)
       RETURNING id`
    );
    const eurPay = await client.query<{ res: { success: boolean; payment_id: string } }>(
      `SELECT platform.rpc_cxp_pay_bill(
         'tenant_homedeluxe2026', $1, $2, 30.00, 'EUR', 38.00,
         NULL, NULL, 'Pago EUR base', NULL, 30.00
       ) AS res`,
      [billId, eurAcc.rows[0].id]
    );
    assert.equal(eurPay.rows[0].res.success, true);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('DAT-04: preserveHistoricalOrderAmounts conserva tasa <= 1.01 y total_secondary persistido sin aplicar tasa de hoy', () => {
  const eurPar = preserveHistoricalOrderAmounts({
    total_primary: '100.00',
    total_secondary: '92.00',
    exchange_rate_applied: '0.9200',
  });
  assert.equal(eurPar.exchange_rate_applied, '0.9200');
  assert.equal(eurPar.total_secondary, '92.00');

  const unitRate = preserveHistoricalOrderAmounts({
    total_primary: '50.00',
    total_secondary: '0.00',
    exchange_rate_applied: '1.0000',
  });
  assert.equal(unitRate.exchange_rate_applied, '1.0000');
  assert.equal(unitRate.total_secondary, '0.00');

  const missingSecondaryWithHistoricalRate = preserveHistoricalOrderAmounts({
    total_primary: '10.00',
    total_secondary: null,
    exchange_rate_applied: '36.5000',
  });
  assert.equal(missingSecondaryWithHistoricalRate.exchange_rate_applied, '36.5000');
  assert.equal(missingSecondaryWithHistoricalRate.total_secondary, '365.00');
});
