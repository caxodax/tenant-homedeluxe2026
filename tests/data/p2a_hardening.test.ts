import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';

const SCHEMA = 'tenant_homedeluxe2026';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('P2A-01: SHIFT_TO_VAULT rechaza turno cerrado y bóveda de otra sucursal (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${SCHEMA}", platform, public, pg_temp`);

    const ts = Date.now();
    const s1 = (
      await client.query<{ id: string }>(
        `INSERT INTO stores (name, code, address, timezone, is_active, is_default)
         VALUES ($1, $2, 'Sede 1', 'America/Caracas', true, false) RETURNING id`,
        [`Sede P2A-1 ${ts}`, `P2A1-${ts}`]
      )
    ).rows[0].id;
    const s2 = (
      await client.query<{ id: string }>(
        `INSERT INTO stores (name, code, address, timezone, is_active, is_default)
         VALUES ($1, $2, 'Sede 2', 'America/Caracas', true, false) RETURNING id`,
        [`Sede P2A-2 ${ts}`, `P2A2-${ts}`]
      )
    ).rows[0].id;

    const reg1 = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_registers (store_id, name, code, is_active) VALUES ($1, $2, $3, true) RETURNING id`,
        [s1, `Caja P2A ${ts}`, `CP2A-${ts}`]
      )
    ).rows[0].id;

    const staffId = (
      await client.query<{ id: string }>(`SELECT id FROM staff_profiles LIMIT 1`)
    ).rows[0].id;

    const closedShift = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status, closed_at)
         VALUES ($1, $2, 'Cajero P2A', 'CLOSED', now()) RETURNING id`,
        [reg1, staffId]
      )
    ).rows[0].id;

    const openShift = (
      await client.query<{ id: string }>(
        `INSERT INTO cash_shifts (register_id, cashier_id, cashier_name, status)
         VALUES ($1, $2, 'Cajero P2A', 'OPEN') RETURNING id`,
        [reg1, staffId]
      )
    ).rows[0].id;

    const vaultS2 = (
      await client.query<{ id: string }>(
        `INSERT INTO cxp_payment_accounts (name, type, currency, store_id, account_scope, is_active, is_default)
         VALUES ($1, 'CASH', 'USD', $2, 'STORE_SAFE_VAULT', true, false) RETURNING id`,
        [`Boveda S2 ${ts}`, s2]
      )
    ).rows[0].id;

    await client.query('SAVEPOINT sp_closed');
    await assert.rejects(
      () =>
        client.query(
          `SELECT platform.rpc_treasury_create_internal_transfer($1, $2::jsonb, NULL)`,
          [
            SCHEMA,
            JSON.stringify({
              transfer_kind: 'SHIFT_TO_VAULT',
              source_shift_id: closedShift,
              destination_account_id: vaultS2,
              sent_amount_original: 10,
              sent_amount_primary: 10,
            }),
          ]
        ),
      /no está abierto/
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_closed');

    await assert.rejects(
      () =>
        client.query(
          `SELECT platform.rpc_treasury_create_internal_transfer($1, $2::jsonb, NULL)`,
          [
            SCHEMA,
            JSON.stringify({
              transfer_kind: 'SHIFT_TO_VAULT',
              source_shift_id: openShift,
              destination_account_id: vaultS2,
              sent_amount_original: 10,
              sent_amount_primary: 10,
            }),
          ]
        ),
      /pertenece a otra sucursal/
    );

    await client.query('ROLLBACK');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
});

test('P2A-02: rpc_fs_pay_table distribuye pagos proporcionalmente en tickets multi-orden (ROLLBACK)', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();
  const fsSchema = 'tenant_shopmarket';

  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO "${fsSchema}", platform, public, pg_temp`);

    const ts = Date.now();
    const storeId = (
      await client.query<{ id: string }>(
        `SELECT id FROM stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
      )
    ).rows[0].id;

    const tableRes = await client.query<{ id: string }>(
      `INSERT INTO fs_tables (store_id, label, status, is_active)
       VALUES ($1, $2, 'OCCUPIED', true) RETURNING id`,
      [storeId, `MP2A-${ts}`]
    );
    const ticketRes = await client.query<{ id: string }>(
      `INSERT INTO fs_table_tickets (table_id, status) VALUES ($1, 'OPEN') RETURNING id`,
      [tableRes.rows[0].id]
    );
    const ticketId = ticketRes.rows[0].id;

    const ord1 = (
      await client.query<{ id: string }>(
        `INSERT INTO orders (order_number, store_id, customer_name, customer_phone, total_primary)
         VALUES ($1, $2, 'Mesa P2A', '04140000000', 30.00) RETURNING id`,
        [`ORD-FS1-${ts}`, storeId]
      )
    ).rows[0].id;
    const ord2 = (
      await client.query<{ id: string }>(
        `INSERT INTO orders (order_number, store_id, customer_name, customer_phone, total_primary)
         VALUES ($1, $2, 'Mesa P2A', '04140000000', 70.00) RETURNING id`,
        [`ORD-FS2-${ts}`, storeId]
      )
    ).rows[0].id;

    await client.query(
      `INSERT INTO fs_ticket_orders (ticket_id, order_id) VALUES ($1, $2), ($1, $3)`,
      [ticketId, ord1, ord2]
    );

    const payRes = await client.query<{ res: { success: boolean; ticket_status: string } }>(
      `SELECT platform.rpc_fs_pay_table($1, $2::uuid, 'FULL', '[]'::jsonb, 0.00, 'CASH_USD', 1.0000, NULL, NULL, false, $3) AS res`,
      [fsSchema, ticketId, `fs-p2a-${ts}`]
    );
    assert.equal(payRes.rows[0].res.success, true);

    const pRows = await client.query<{ order_id: string; amount: string }>(
      `SELECT order_id, amount FROM payments WHERE order_id IN ($1, $2) ORDER BY amount ASC`,
      [ord1, ord2]
    );
    assert.equal(pRows.rowCount, 2, 'Ambas órdenes deben recibir su fila de pago proporcional');
    assert.equal(Number(pRows.rows[0].amount), 30);
    assert.equal(Number(pRows.rows[1].amount), 70);

    await client.query('ROLLBACK');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
});

test('P2A-03: rpc_tenant_sync_platform_state y rpc_tenant_merge_plugin_config SECURITY DEFINER + permisos', async () => {
  const { pool } = await import('@/lib/db');
  const client = await pool.connect();

  try {
    const procRes = await client.query<{
      proname: string;
      prosecdef: boolean;
      public_exec: boolean;
      runtime_exec: boolean;
    }>(
      `SELECT p.proname,
              p.prosecdef,
              has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
              has_function_privilege('marketos_tenant_runtime', p.oid, 'EXECUTE') AS runtime_exec
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'platform'
         AND p.proname IN ('rpc_tenant_sync_platform_state', 'rpc_tenant_merge_plugin_config')
       ORDER BY p.proname`
    );
    assert.equal(procRes.rowCount, 2);
    for (const row of procRes.rows) {
      assert.equal(row.prosecdef, true, `${row.proname} debe ser SECURITY DEFINER`);
      assert.equal(row.public_exec, false, `PUBLIC no debe ejecutar ${row.proname}`);
      assert.equal(row.runtime_exec, true, `marketos_tenant_runtime debe poder ejecutar ${row.proname}`);
    }
  } finally {
    client.release();
  }
});
