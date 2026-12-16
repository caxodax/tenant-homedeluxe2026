import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';

process.env.DATABASE_URL ??=
  'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??=
  '0123456789abcdef0123456789abcdef-r207-08-09-test-key';

const SCHEMA = 'tenant_homedeluxe2026';
const OTHER_SCHEMA = 'tenant_shopmarket';
const ROOT = path.resolve(import.meta.dirname, '../..');

class RollbackSentinel extends Error {
  constructor() {
    super('ROLLBACK_TEST_SENTINEL');
  }
}

async function runRolledBack(
  schema: string,
  fn: (client: PoolClient) => Promise<void>
): Promise<void> {
  const { withTenantDb } = await import('@/lib/db');
  await assert.rejects(
    withTenantDb(schema, null, async (client) => {
      await fn(client);
      throw new RollbackSentinel();
    }),
    (err: unknown) => err instanceof RollbackSentinel
  );
}

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('R2-07 (1): conversión multimoneda exacta, cxp_advances original_amount, idempotencia, validaciones CxP y Appts + 043 intacta', async () => {
  const m043Size = fs.statSync(
    path.resolve(ROOT, '../migrations/043_appointments_booking_plugin_v1.sql')
  ).size;
  assert.equal(m043Size, 200066);

  await runRolledBack(SCHEMA, async (client) => {
    // 1. Matriz determinista platform._fn_convert_to_account_currency
    const matrix = await client.query<{
      c_usd_usd: string;
      c_ves_ves: string;
      c_usd_ves: string;
      c_ves_usd: string;
    }>(
      `SELECT
         platform._fn_convert_to_account_currency(100, 100, 'USD', 'USD', 'USD', 55)::text AS c_usd_usd,
         platform._fn_convert_to_account_currency(100, 5500, 'VES', 'VES', 'USD', 55)::text AS c_ves_ves,
         platform._fn_convert_to_account_currency(100, 100, 'USD', 'VES', 'USD', 55)::text AS c_usd_ves,
         platform._fn_convert_to_account_currency(100, 5500, 'VES', 'USD', 'USD', 55)::text AS c_ves_usd`
    );
    assert.equal(Number(matrix.rows[0].c_usd_usd), 100);
    assert.equal(Number(matrix.rows[0].c_ves_ves), 5500);
    assert.equal(Number(matrix.rows[0].c_usd_ves), 5500);
    assert.equal(Number(matrix.rows[0].c_ves_usd), 100);

    const ts = Date.now();
    const staffId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".staff_profiles (full_name, email, role, is_active)
         VALUES ('Owner R207', $1, 'OWNER', true) RETURNING id`,
        [`owner-r207-${ts}@test.local`]
      )
    ).rows[0].id;

    const storeId = (
      await client.query<{ id: string }>(
        `SELECT id FROM "${SCHEMA}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
      )
    ).rows[0].id;

    const supId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_suppliers (name, phone, category, is_active)
         VALUES ('Proveedor R207', '04141112233', 'MERCHANDISE', true) RETURNING id`
      )
    ).rows[0].id;

    const inactiveSupId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_suppliers (name, phone, category, is_active)
         VALUES ('Proveedor Inactivo R207', '04141112244', 'MERCHANDISE', false) RETURNING id`
      )
    ).rows[0].id;

    const usdAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_payment_accounts
           (name, type, account_scope, currency, track_running_balance, current_balance_original, current_balance_primary, is_active)
         VALUES ('Caja USD R207', 'CASH', 'CORPORATE_BANK', 'USD', true, 1000.00, 1000.00, true) RETURNING id`
      )
    ).rows[0].id;

    const vesAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_payment_accounts
           (name, type, account_scope, currency, track_running_balance, current_balance_original, current_balance_primary, is_active)
         VALUES ('Banco VES R207', 'BANK', 'CORPORATE_BANK', 'VES', true, 100000.00, 1818.18, true) RETURNING id`
      )
    ).rows[0].id;

    const inactiveAccId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_payment_accounts
           (name, type, account_scope, currency, track_running_balance, is_active)
         VALUES ('Banco Inactivo R207', 'BANK', 'CORPORATE_BANK', 'USD', true, false) RETURNING id`
      )
    ).rows[0].id;

    // 2A. Anticipo USD 100 desde cuenta USD a tasa 55 -> original_amount = 100.00 (no 5500) y ledger -100/-100
    const idemKey1 = crypto.randomUUID();
    const advUsdRes = await client.query<{
      res: {
        success: boolean;
        idempotent: boolean;
        advance_id: string;
        original_amount: number;
      };
    }>(
      `SELECT platform.rpc_cxp_register_advance(
         $1, $2::uuid, 100.00, $3::uuid, 'USD', 55.00,
         'Anticipo USD R207', $4::uuid, 'UNLINKED', NULL, NULL, $5, NULL
       ) AS res`,
      [SCHEMA, supId, usdAccId, staffId, idemKey1]
    );
    assert.equal(advUsdRes.rows[0].res.success, true);
    assert.equal(advUsdRes.rows[0].res.idempotent, false);
    assert.equal(Number(advUsdRes.rows[0].res.original_amount), 100);

    const advUsdRow = (
      await client.query<{ original_amount: string }>(
        `SELECT original_amount FROM "${SCHEMA}".cxp_advances WHERE id = $1`,
        [advUsdRes.rows[0].res.advance_id]
      )
    ).rows[0];
    assert.equal(Number(advUsdRow.original_amount), 100);

    const advUsdLedger = (
      await client.query<{ delta_original: string; delta_primary: string }>(
        `SELECT delta_original, delta_primary FROM "${SCHEMA}".treasury_account_ledger
         WHERE reference_type = 'cxp_advance' AND reference_id = $1`,
        [advUsdRes.rows[0].res.advance_id]
      )
    ).rows[0];
    assert.equal(Number(advUsdLedger.delta_original), -100);
    assert.equal(Number(advUsdLedger.delta_primary), -100);

    // Idempotencia con mismo idempotency_key -> sin fila extra
    const advReplay = await client.query<{
      res: { idempotent: boolean; advance_id: string };
    }>(
      `SELECT platform.rpc_cxp_register_advance(
         $1, $2::uuid, 100.00, $3::uuid, 'USD', 55.00,
         'Anticipo USD R207', $4::uuid, 'UNLINKED', NULL, NULL, $5, NULL
       ) AS res`,
      [SCHEMA, supId, usdAccId, staffId, idemKey1]
    );
    assert.equal(advReplay.rows[0].res.idempotent, true);
    assert.equal(advReplay.rows[0].res.advance_id, advUsdRes.rows[0].res.advance_id);

    // 2B. Anticipo USD 100 pagado desde cuenta VES @ 55 -> ledger delta_original = -5500, delta_primary = -100
    const advVesRes = await client.query<{ res: { advance_id: string } }>(
      `SELECT platform.rpc_cxp_register_advance(
         $1, $2::uuid, 100.00, $3::uuid, 'USD', 55.00,
         'Anticipo USD desde VES R207', $4::uuid, 'UNLINKED', NULL, NULL, $5, NULL
       ) AS res`,
      [SCHEMA, supId, vesAccId, staffId, crypto.randomUUID()]
    );
    const advVesLedger = (
      await client.query<{ delta_original: string; delta_primary: string }>(
        `SELECT delta_original, delta_primary FROM "${SCHEMA}".treasury_account_ledger
         WHERE reference_type = 'cxp_advance' AND reference_id = $1`,
        [advVesRes.rows[0].res.advance_id]
      )
    ).rows[0];
    assert.equal(Number(advVesLedger.delta_original), -5500);
    assert.equal(Number(advVesLedger.delta_primary), -100);

    // 2C. Validaciones: proveedor inactivo o cuenta inactiva fallan explícitamente
    await client.query('SAVEPOINT sp_adv_invalid_sup');
    await assert.rejects(
      client.query(
        `SELECT platform.rpc_cxp_register_advance(
           $1, $2::uuid, 50.00, $3::uuid, 'USD', 55.00,
           'Debe fallar proveedor inactivo', $4::uuid
         )`,
        [SCHEMA, inactiveSupId, usdAccId, staffId]
      ),
      /inactivo/i
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_adv_invalid_sup');

    await client.query('SAVEPOINT sp_adv_invalid_acc');
    await assert.rejects(
      client.query(
        `SELECT platform.rpc_cxp_register_advance(
           $1, $2::uuid, 50.00, $3::uuid, 'USD', 55.00,
           'Debe fallar cuenta inactiva', $4::uuid
         )`,
        [SCHEMA, supId, inactiveAccId, staffId]
      ),
      /inactiva|no existe/i
    );
    await client.query('ROLLBACK TO SAVEPOINT sp_adv_invalid_acc');

    // 3. rpc_cxp_pay_bill: factura 100 USD, pago USD 50 desde cuenta VES @ 55 -> ledger -2750.00 / -50.00
    const billId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".cxp_bills (
           internal_number, supplier_id, issue_date, due_date,
           total_primary, total_usd, balance_primary, balance_usd, status, created_by
         ) VALUES (
           $1, $2, CURRENT_DATE, CURRENT_DATE + interval '10 days',
           100.00, 100.00, 100.00, 100.00, 'OPEN', $3
         ) RETURNING id`,
        [`CXP-R207-${ts}`, supId, staffId]
      )
    ).rows[0].id;

    const payBillRes = await client.query<{
      res: { success: boolean; payment_id: string };
    }>(
      `SELECT platform.rpc_cxp_pay_bill(
         $1, $2::uuid, $3::uuid, 50.00, 'USD', 55.00, 'BCV test', $4::uuid,
         'Pago USD desde VES', NULL, 50.00, $5
       ) AS res`,
      [SCHEMA, billId, vesAccId, staffId, crypto.randomUUID()]
    );
    assert.equal(payBillRes.rows[0].res.success, true);
    const payBillLedger = (
      await client.query<{ delta_original: string; delta_primary: string }>(
        `SELECT delta_original, delta_primary FROM "${SCHEMA}".treasury_account_ledger
         WHERE reference_type = 'cxp_payment' AND reference_id = $1`,
        [payBillRes.rows[0].res.payment_id]
      )
    ).rows[0];
    assert.equal(Number(payBillLedger.delta_original), -2750);
    assert.equal(Number(payBillLedger.delta_primary), -50);

    // 4. Citas (rpc_appt_submit_payment + rpc_appt_verify_payment): USD 50 en cuenta VES @ 55 -> +2750 / +50
    const specId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".appt_specialties (name, slug) VALUES ('Esp R207', $1) RETURNING id`,
        [`esp-r207-${ts}`]
      )
    ).rows[0].id;
    const svcId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".appt_services
           (specialty_id, name, slug, duration_minutes, price_primary, deposit_mode, deposit_value, is_active)
         VALUES ($1, 'Servicio R207', $2, 30, 100.00, 'FIXED', 50.00, true) RETURNING id`,
        [specId, `svc-r207-${ts}`]
      )
    ).rows[0].id;
    const resId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".appt_resources
           (resource_type, primary_store_id, display_name, capacity, is_active)
         VALUES ('STAFF', $1, 'Especialista R207', 1, true) RETURNING id`,
        [storeId]
      )
    ).rows[0].id;

    const start = new Date(Date.now() + 40 * 86400_000);
    const end = new Date(start.getTime() + 30 * 60_000);
    const bookingId = (
      await client.query<{ id: string }>(
        `INSERT INTO "${SCHEMA}".appt_bookings (
           booking_code, store_id, specialty_id, service_id, primary_resource_id,
           customer_name, customer_phone, customer_phone_digits, customer_id_number_raw, customer_id_digits,
           starts_at, ends_at, resource_blocked_from, resource_blocked_until,
           status, deposit_required_primary
         ) VALUES (
           $1, $2, $3, $4, $5,
           'Paciente R207', '04141234567', '04141234567', 'V-19000111', '19000111',
           $6, $7, $6, $7,
           'PENDING_DEPOSIT', 50.00
         ) RETURNING id`,
        [`CIT-R207-${ts}`, storeId, specId, svcId, resId, start.toISOString(), end.toISOString()]
      )
    ).rows[0].id;

    const subImmRes = await client.query<{ res: { payment: { id: string } } }>(
      `SELECT platform.rpc_appt_submit_payment(
         $1, NULL, $2::jsonb, $3::uuid
       ) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          booking_id: bookingId,
          payment_kind: 'DEPOSIT',
          method: 'CASH_USD',
          currency: 'USD',
          amount_original: 50,
          exchange_rate_applied: 55,
          payment_account_id: vesAccId,
          verify_immediately: true,
        }),
        staffId,
      ]
    );
    const subImmLedger = (
      await client.query<{ delta_original: string; delta_primary: string }>(
        `SELECT delta_original, delta_primary FROM "${SCHEMA}".treasury_account_ledger
         WHERE reference_type = 'APPT_PAYMENT' AND reference_id = $1`,
        [subImmRes.rows[0].res.payment.id]
      )
    ).rows[0];
    assert.equal(Number(subImmLedger.delta_original), 2750);
    assert.equal(Number(subImmLedger.delta_primary), 50);

    const subPendingRes = await client.query<{ res: { payment: { id: string } } }>(
      `SELECT platform.rpc_appt_submit_payment(
         $1, NULL, $2::jsonb, $3::uuid
       ) AS res`,
      [
        SCHEMA,
        JSON.stringify({
          booking_id: bookingId,
          payment_kind: 'BALANCE',
          method: 'CASH_USD',
          currency: 'USD',
          amount_original: 50,
          exchange_rate_applied: 55,
          payment_account_id: vesAccId,
          verify_immediately: false,
        }),
        staffId,
      ]
    );
    const pendingPayId = subPendingRes.rows[0].res.payment.id;
    const verifyRes = await client.query<{ res: { success: boolean } }>(
      `SELECT platform.rpc_appt_verify_payment($1, $2::uuid, 'VERIFY', NULL, $3::uuid, $4::uuid) AS res`,
      [SCHEMA, pendingPayId, staffId, vesAccId]
    );
    assert.equal(verifyRes.rows[0].res.success, true);

    const verifyLedger = (
      await client.query<{ delta_original: string; delta_primary: string }>(
        `SELECT delta_original, delta_primary FROM "${SCHEMA}".treasury_account_ledger
         WHERE reference_type = 'APPT_PAYMENT' AND reference_id = $1`,
        [pendingPayId]
      )
    ).rows[0];
    assert.equal(Number(verifyLedger.delta_original), 2750);
    assert.equal(Number(verifyLedger.delta_primary), 50);
  });
});

test('R2-08 (2): cola POS offline (Dexie v6 + enqueue + processSyncQueue) aísla estrictamente por tenant_slug', async () => {
  const { posDb } = await import('@/lib/pos/offline-db');
  const {
    createInMemoryPosQueueAdapter,
    enqueueOfflineSale,
    enqueueOfflineShiftMovement,
    processSyncQueue,
  } = await import('@/lib/pos/sync-queue');

  assert.equal(posDb.verno, 6);

  const adapter = createInMemoryPosQueueAdapter();

  await assert.rejects(
    enqueueOfflineSale(
      {
        tenant_slug: '   ',
        offline_ticket_ref: 'OFF-NO-TENANT',
        offline_timestamp: Date.now(),
        store_id: '00000000-0000-4000-8000-000000000001',
        customer_name: 'Anon',
        customer_phone: '04140000000',
        items: [],
        subtotal_usd: 10,
        discount_usd: 0,
        tax_usd: 0,
        shipping_usd: 0,
        total_usd: 10,
        exchange_rate_applied: 1,
        payment: { method: 'CASH', amount: 10, currency: 'USD' },
      },
      adapter
    ),
    /tenant_slug/i
  );

  await enqueueOfflineSale(
    {
      tenant_slug: 'HomeDeluxe2026',
      offline_ticket_ref: 'OFF-HD-1',
      offline_timestamp: 1000,
      store_id: '00000000-0000-4000-8000-000000000001',
      customer_name: 'Cliente HD',
      customer_phone: '04141111111',
      items: [
        {
          product_id: '00000000-0000-4000-8000-000000000010',
          product_name: 'Prod HD',
          quantity: 1,
          unit_price_usd: 25,
          total_price_usd: 25,
        },
      ],
      subtotal_usd: 25,
      discount_usd: 0,
      tax_usd: 0,
      shipping_usd: 0,
      total_usd: 25,
      exchange_rate_applied: 55,
      payment: { method: 'CASH', amount: 25, currency: 'USD' },
    },
    adapter
  );

  await enqueueOfflineShiftMovement(
    {
      tenant_slug: 'homedeluxe2026',
      client_movement_id: 'mov-hd-1',
      shift_id: '00000000-0000-4000-8000-000000000101',
      store_id: '00000000-0000-4000-8000-000000000001',
      movement_type: 'CASH_IN',
      method: 'CASH_USD',
      currency: 'USD',
      amount_original: 10,
      amount_primary: 10,
      exchange_rate_applied: 55,
      reason_category: 'CHANGE_FLOAT',
      notes: 'Fondo HD',
      created_at_ms: 1001,
    },
    adapter
  );

  await enqueueOfflineSale(
    {
      tenant_slug: 'shopmarket',
      offline_ticket_ref: 'OFF-SM-1',
      offline_timestamp: 1002,
      store_id: '00000000-0000-4000-8000-000000000002',
      customer_name: 'Cliente SM',
      customer_phone: '04142222222',
      items: [
        {
          product_id: '00000000-0000-4000-8000-000000000020',
          product_name: 'Prod SM',
          quantity: 1,
          unit_price_usd: 30,
          total_price_usd: 30,
        },
      ],
      subtotal_usd: 30,
      discount_usd: 0,
      tax_usd: 0,
      shipping_usd: 0,
      total_usd: 30,
      exchange_rate_applied: 55,
      payment: { method: 'CASH', amount: 30, currency: 'USD' },
    },
    adapter
  );

  await enqueueOfflineShiftMovement(
    {
      tenant_slug: 'shopmarket',
      client_movement_id: 'mov-sm-1',
      shift_id: '00000000-0000-4000-8000-000000000202',
      store_id: '00000000-0000-4000-8000-000000000002',
      movement_type: 'CASH_IN',
      method: 'CASH_USD',
      currency: 'USD',
      amount_original: 15,
      amount_primary: 15,
      exchange_rate_applied: 55,
      reason_category: 'CHANGE_FLOAT',
      notes: 'Fondo SM',
      created_at_ms: 1003,
    },
    adapter
  );

  const sentRequests: Array<{ tenant_slug: string; refs: string[]; movIds: string[] }> = [];
  const fakeFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || '{}')) as {
      tenant_slug: string;
      sales_batch?: Array<{ offline_ticket_ref: string }>;
      shift_movements_batch?: Array<{ client_movement_id: string }>;
    };
    const refs = (body.sales_batch || []).map((s) => s.offline_ticket_ref);
    const movIds = (body.shift_movements_batch || []).map((m) => m.client_movement_id);
    sentRequests.push({ tenant_slug: body.tenant_slug, refs, movIds });
    return new Response(
      JSON.stringify({
        success: true,
        details: refs.map((offline_ref) => ({ offline_ref, status: 'RECONCILED' })),
        shift_movements_results: movIds.map((client_movement_id) => ({
          client_movement_id,
          status: 'RECORDED',
        })),
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const hdSync = await processSyncQueue('homedeluxe2026', { adapter, fetchFn: fakeFetch });
  assert.equal(hdSync.success, true);
  assert.equal(hdSync.synced, 2);

  for (const req of sentRequests) {
    assert.equal(req.tenant_slug, 'homedeluxe2026');
    assert.equal(req.refs.includes('OFF-SM-1'), false);
    assert.equal(req.movIds.includes('mov-sm-1'), false);
  }
  assert.equal(adapter.sales.find((s) => s.offline_ticket_ref === 'OFF-HD-1')?.sync_status, 'synced');
  assert.equal(adapter.sales.find((s) => s.offline_ticket_ref === 'OFF-SM-1')?.sync_status, 'pending');
  assert.equal(adapter.shiftMovements.find((m) => m.client_movement_id === 'mov-sm-1')?.sync_status, 'pending');

  const smSync = await processSyncQueue('shopmarket', { adapter, fetchFn: fakeFetch });
  assert.equal(smSync.success, true);
  assert.equal(smSync.synced, 2);
  assert.equal(adapter.sales.find((s) => s.offline_ticket_ref === 'OFF-SM-1')?.sync_status, 'synced');
  assert.equal(adapter.shiftMovements.find((m) => m.client_movement_id === 'mov-sm-1')?.sync_status, 'synced');
});

test('R2-09 (3): withTenantDb impone SET LOCAL ROLE por tenant, rechaza cross-tenant/admin con 42501, protege ROLLBACK roto y exige TLS estricto', async () => {
  const { buildPgSslConfig, withTenantDb } = await import('@/lib/db');
  const { buildPgSslConfig: buildCpPgSslConfig } = await import(
    '../../../marketos-control-plane/src/lib/db'
  );

  // 1. SET LOCAL ROLE real y bloqueo 42501 cross-tenant / admin / DDL
  await withTenantDb(SCHEMA, null, async (client) => {
    const who = await client.query<{ current_user: string }>('SELECT current_user');
    assert.equal(who.rows[0].current_user, `role_${SCHEMA}`);

    const own = await client.query<{ business_name: string }>(
      `SELECT business_name FROM "${SCHEMA}".settings WHERE key = 'general' LIMIT 1`
    );
    assert.ok((own.rowCount || 0) >= 1);

    const probes = [
      { label: 'cross-tenant table', sql: `SELECT * FROM "${OTHER_SCHEMA}".orders LIMIT 1` },
      { label: 'platform.super_admins', sql: `SELECT * FROM platform.super_admins LIMIT 1` },
      {
        label: 'admin migration RPC',
        sql: `SELECT platform.rpc_apply_migration_to_single_tenant('${OTHER_SCHEMA}', 'x', 'SELECT 1', false)`,
      },
      {
        label: 'cross-tenant SECURITY INVOKER RPC',
        sql: `SELECT platform.rpc_core_fiscal_summary('${OTHER_SCHEMA}', NULL, NULL, NULL)`,
      },
    ];

    for (let i = 0; i < probes.length; i += 1) {
      const sp = `sp_probe_${i}`;
      await client.query(`SAVEPOINT ${sp}`);
      await assert.rejects(
        client.query(probes[i].sql),
        (err: unknown) => (err as { code?: string })?.code === '42501',
        `${probes[i].label} debía fallar con SQLSTATE 42501`
      );
      await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
    }
  });

  // 2. ROLLBACK roto re-lanza el error de dominio original y llama client.release(true)
  let releasedWith: unknown = 'NOT_CALLED';
  const brokenPool = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql === 'ROLLBACK') {
            throw new Error('ECONNRESET');
          }
          return { rows: [], rowCount: 0 };
        },
        release(destroy?: boolean) {
          releasedWith = destroy;
        },
      } as unknown as PoolClient;
    },
  };

  await assert.rejects(
    withTenantDb(
      SCHEMA,
      null,
      async () => {
        throw new Error('DOMAIN_ERR');
      },
      { dbPool: brokenPool }
    ),
    (err: unknown) => err instanceof Error && err.message === 'DOMAIN_ERR'
  );
  assert.equal(releasedWith, true);

  // 3. TLS estricto por defecto en production/cloud y local sin SSL
  for (const builder of [buildPgSslConfig, buildCpPgSslConfig]) {
    assert.deepEqual(builder({ NODE_ENV: 'production' }), { rejectUnauthorized: true });
    assert.deepEqual(
      builder({ NODE_ENV: 'production', DATABASE_TLS_ALLOW_INSECURE: 'true' }),
      { rejectUnauthorized: false }
    );
    assert.deepEqual(
      builder({
        NODE_ENV: 'production',
        DATABASE_CA_CERT: '-----BEGIN CERTIFICATE-----\\nABC\\n-----END CERTIFICATE-----',
      }),
      {
        rejectUnauthorized: true,
        ca: '-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----',
      }
    );
    assert.equal(
      builder({
        NODE_ENV: 'development',
        DATABASE_URL: 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local',
      }),
      undefined
    );
  }
});
