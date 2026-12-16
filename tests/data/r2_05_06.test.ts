import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-r205-06-test-key';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

test('R2-05 Payroll: 2 rpc_pay_generate_run simultáneos crean 1 sola corrida, índice único bloquea duplicado, adelanto posterior no se condona, secundario >120M aprueba sin overflow y advances/disburse son idempotentes', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { POST: disbursePost } = await import('@/app/api/admin/[slug]/payroll/runs/[id]/disburse/route');
  const { POST: advancesPost } = await import('@/app/api/admin/[slug]/payroll/advances/route');

  const schema = 'tenant_homedeluxe2026';
  const ts = Date.now();
  const shortSuffix = String(ts).slice(-6);

  const created = {
    staffId: '' as string,
    empId: '' as string,
    periodId: '' as string,
    accountId: '' as string,
    advanceIds: [] as string[],
    runId: '' as string,
  };

  try {
    const passHash = await hashPassword('PayrollR205!2026');
    const staffRes = await pool.query<{ id: string; email: string; full_name: string }>(
      `INSERT INTO "${schema}".staff_profiles (full_name, email, role, password_hash, is_active)
       VALUES ('Owner R205', $1, 'OWNER', $2, true)
       RETURNING id, email, full_name`,
      [`owner-r205-${ts}@test.local`, passHash]
    );
    created.staffId = staffRes.rows[0].id;

    // Colaborador WEEKLY aislado para no mezclar con empleados BIWEEKLY existentes
    const empRes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".pay_employees (
         first_name, last_name, id_document, phone, job_title, department,
         hired_at, base_salary_primary, base_salary_secondary, payment_frequency, is_active
       ) VALUES (
         'Prueba', 'R205', $1, $2, 'Analista QA', 'Finanzas',
         DATE '2026-01-01', 2500.00, 0.00, 'WEEKLY', true
       ) RETURNING id`,
      [`V-${ts}`, `0414${shortSuffix}1`]
    );
    created.empId = empRes.rows[0].id;

    // Cuenta VES corporativa con tracking en ledger
    const accRes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".cxp_payment_accounts (
         name, type, account_scope, currency, is_active, track_running_balance,
         current_balance_original, current_balance_primary
       ) VALUES (
         $1, 'BANK', 'CORPORATE_BANK', 'VES', true, true,
         500000000.00, 10000.00
       ) RETURNING id`,
      [`Banco Nómina R205 ${ts}`]
    );
    created.accountId = accRes.rows[0].id;

    // Adelanto A previo a la corrida: 200 USD en 2 cuotas (cuota = 100 USD)
    const advARes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".pay_advances (
         advance_number, employee_id, requested_amount_primary, approved_amount_primary,
         pending_amount_primary, exchange_rate_snapshot, reason,
         installments_total, installments_remaining, status, requested_by, approved_by, approved_at
       ) VALUES (
         $1, $2, 200.00, 200.00, 200.00, 1.0000, 'Adelanto A previo R205',
         2, 2, 'APPROVED', $3, $3, now()
       ) RETURNING id`,
      [`ADV-R205-A-${ts}`, created.empId, created.staffId]
    );
    const advAId = advARes.rows[0].id;
    created.advanceIds.push(advAId);

    const periodRes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".pay_periods (period_code, start_date, end_date, payment_frequency, status)
       VALUES ($1, DATE '2026-12-07', DATE '2026-12-13', 'WEEKLY', 'DRAFT')
       RETURNING id`,
      [`NOM-R205-${ts}`]
    );
    created.periodId = periodRes.rows[0].id;

    // 1. Concurrencia real: 2 llamadas paralelas rpc_pay_generate_run sobre el mismo período
    const [gen1, gen2] = await Promise.all([
      pool.query<{ result: { run_id: string } }>(
        `SELECT platform.rpc_pay_generate_run($1, $2, $3) AS result`,
        [schema, created.periodId, created.staffId]
      ),
      pool.query<{ result: { run_id: string } }>(
        `SELECT platform.rpc_pay_generate_run($1, $2, $3) AS result`,
        [schema, created.periodId, created.staffId]
      ),
    ]);
    const runId = gen1.rows[0].result.run_id;
    created.runId = runId;
    assert.equal(gen2.rows[0].result.run_id, runId, 'Ambas ejecuciones deben converger en 1 única corrida');

    const runsCountRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "${schema}".pay_runs WHERE period_id = $1 AND status <> 'CANCELLED'`,
      [created.periodId]
    );
    assert.equal(runsCountRes.rows[0].cnt, 1, 'Debe existir exactamente 1 corrida activa por período');

    // Índice único parcial debe rechazar cualquier INSERT directo duplicado
    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO "${schema}".pay_runs (run_number, period_id, status) VALUES ($1, $2, 'DRAFT')`,
          [`RUN-DUP-${ts}`, created.periodId]
        ),
      (err: unknown) => (err as { code?: string })?.code === '23505'
    );

    // Verificar snapshot exacto de advance_deductions en pay_run_lines
    const lineRes = await pool.query<{
      net_salary_primary: string;
      advance_deductions: Array<{ advance_id: string; amount_primary: number }>;
    }>(
      `SELECT net_salary_primary, advance_deductions
       FROM "${schema}".pay_run_lines
       WHERE run_id = $1 AND employee_id = $2`,
      [runId, created.empId]
    );
    assert.equal(Number(lineRes.rows[0].net_salary_primary), 2400);
    assert.deepEqual(lineRes.rows[0].advance_deductions, [
      { advance_id: advAId, amount_primary: 100 },
    ]);

    // 2. Crear Adelanto B DESPUÉS de generar la corrida (NO deducido en la línea)
    const advBRes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".pay_advances (
         advance_number, employee_id, requested_amount_primary, approved_amount_primary,
         pending_amount_primary, exchange_rate_snapshot, reason,
         installments_total, installments_remaining, status, requested_by, approved_by, approved_at
       ) VALUES (
         $1, $2, 300.00, 300.00, 300.00, 1.0000, 'Adelanto B posterior R205',
         1, 1, 'APPROVED', $3, $3, now()
       ) RETURNING id`,
      [`ADV-R205-B-${ts}`, created.empId, created.staffId]
    );
    const advBId = advBRes.rows[0].id;
    created.advanceIds.push(advBId);

    // 3. Aprobar con tasa 55,000 -> neto secundario >120M (con o sin IVSS/FAOV activos) sin overflow
    const approveRes = await pool.query<{
      result: { total_net_primary: number; total_net_secondary: number; status: string };
    }>(
      `SELECT platform.rpc_pay_approve_run($1, $2, $3, $4) AS result`,
      [schema, runId, 55000.0, created.staffId]
    );
    assert.equal(approveRes.rows[0].result.status, 'APPROVED');
    const approvedNetPrimary = Number(approveRes.rows[0].result.total_net_primary);
    const approvedNetSecondary = Number(approveRes.rows[0].result.total_net_secondary);
    assert.ok(approvedNetSecondary > 120000000, `Neto secundario (${approvedNetSecondary}) debe superar 120M sin overflow`);
    assert.equal(approvedNetSecondary, Math.round(approvedNetPrimary * 55000 * 100) / 100);

    // 4. Dispersar vía endpoint HTTP con Idempotency-Key + replay
    const token = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: created.staffId,
      email: staffRes.rows[0].email,
      fullName: staffRes.rows[0].full_name,
      role: 'OWNER',
      tenantSlug: 'homedeluxe2026',
      schemaName: schema,
      ver: 1,
    });
    const disburseIdemKey = crypto.randomUUID();
    const mkDisburseReq = () =>
      new NextRequest(`http://localhost/api/admin/homedeluxe2026/payroll/runs/${runId}/disburse`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': disburseIdemKey,
        },
        body: JSON.stringify({
          account_id: created.accountId,
          disbursement_method: 'TRANSFER',
          reference: `NOM-${ts}`,
        }),
      });

    const dRes1 = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      disbursePost(mkDisburseReq(), { params: Promise.resolve({ slug: 'homedeluxe2026', id: runId }) })
    );
    assert.equal(dRes1.status, 200);
    const dBody1 = await dRes1.json();
    assert.equal(dBody1.status, 'DISBURSED');
    assert.equal(dBody1.idempotent, false);

    // Adelanto A bajó de 200 a 100; Adelanto B NO se condonó (sigue en 300 APPROVED)
    const advAfterRes = await pool.query<{
      id: string;
      pending_amount_primary: string;
      installments_remaining: number;
      status: string;
    }>(
      `SELECT id, pending_amount_primary, installments_remaining, status
       FROM "${schema}".pay_advances WHERE id = ANY($1::uuid[])`,
      [[advAId, advBId]]
    );
    const advMap = new Map(advAfterRes.rows.map((r) => [r.id, r]));
    assert.equal(Number(advMap.get(advAId)?.pending_amount_primary), 100);
    assert.equal(advMap.get(advAId)?.installments_remaining, 1);
    assert.equal(advMap.get(advAId)?.status, 'PARTIALLY_DEDUCTED');
    assert.equal(Number(advMap.get(advBId)?.pending_amount_primary), 300);
    assert.equal(advMap.get(advBId)?.installments_remaining, 1);
    assert.equal(advMap.get(advBId)?.status, 'APPROVED');

    // Replay de disburse con la misma idempotency-key
    const dRes2 = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      disbursePost(mkDisburseReq(), { params: Promise.resolve({ slug: 'homedeluxe2026', id: runId }) })
    );
    assert.equal(dRes2.status, 200);
    const dBody2 = await dRes2.json();
    assert.equal(dBody2.idempotent, true);

    const runLedgerRes = await pool.query<{ cnt: number; delta_original: string }>(
      `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(delta_original), 0)::text AS delta_original
       FROM "${schema}".treasury_account_ledger
       WHERE account_id = $1 AND reference_type = 'pay_run' AND reference_id = $2`,
      [created.accountId, runId]
    );
    assert.equal(runLedgerRes.rows[0].cnt, 1);
    assert.equal(Number(runLedgerRes.rows[0].delta_original), -approvedNetSecondary);

    // 5. POST /payroll/advances con account_id debita tesorería y soporta replay idempotente
    const advIdemKey = crypto.randomUUID();
    const mkAdvReq = () =>
      new NextRequest('http://localhost/api/admin/homedeluxe2026/payroll/advances', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': advIdemKey,
        },
        body: JSON.stringify({
          employee_id: created.empId,
          requested_amount_primary: 50,
          approved_amount_primary: 50,
          reason: 'Adelanto tesorería R205',
          installments_total: 1,
          account_id: created.accountId,
          exchange_rate_snapshot: 100,
        }),
      });

    const aRes1 = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      advancesPost(mkAdvReq(), { params: Promise.resolve({ slug: 'homedeluxe2026' }) })
    );
    assert.equal(aRes1.status, 201);
    const aBody1 = await aRes1.json();
    created.advanceIds.push(aBody1.advance.id);

    const aRes2 = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      advancesPost(mkAdvReq(), { params: Promise.resolve({ slug: 'homedeluxe2026' }) })
    );
    assert.equal(aRes2.status, 200);
    const aBody2 = await aRes2.json();
    assert.equal(aBody2.idempotent, true);
    assert.equal(aBody2.advance.id, aBody1.advance.id);

    const advLedgerRes = await pool.query<{ cnt: number; delta_original: string; delta_primary: string }>(
      `SELECT COUNT(*)::int AS cnt,
              COALESCE(SUM(delta_original), 0)::text AS delta_original,
              COALESCE(SUM(delta_primary), 0)::text AS delta_primary
       FROM "${schema}".treasury_account_ledger
       WHERE account_id = $1 AND reference_type = 'pay_advance' AND reference_id = $2`,
      [created.accountId, aBody1.advance.id]
    );
    assert.equal(advLedgerRes.rows[0].cnt, 1);
    assert.equal(Number(advLedgerRes.rows[0].delta_original), -5000);
    assert.equal(Number(advLedgerRes.rows[0].delta_primary), -50);

    // 6. Verificar que payroll/page.tsx ya no consulta exchange_rates y lee settings
    const payrollPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'app/t/[slug]/(admin)/admin/payroll/page.tsx'),
      'utf8'
    );
    assert.equal(payrollPageSrc.includes('.exchange_rates'), false);
    assert.equal(payrollPageSrc.includes('.settings'), true);
  } finally {
    const refIds = [created.runId, ...created.advanceIds].filter(Boolean);
    if (refIds.length > 0) {
      await pool.query(
        `DELETE FROM "${schema}".treasury_account_ledger WHERE reference_id = ANY($1::uuid[])`,
        [refIds]
      ).catch(() => {});
    }
    if (created.runId) {
      await pool.query(`DELETE FROM "${schema}".pay_disbursements WHERE run_id = $1`, [created.runId]).catch(() => {});
      await pool.query(`DELETE FROM "${schema}".pay_runs WHERE id = $1`, [created.runId]).catch(() => {});
    }
    if (created.periodId) {
      await pool.query(`DELETE FROM "${schema}".pay_periods WHERE id = $1`, [created.periodId]).catch(() => {});
    }
    if (created.advanceIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".pay_advances WHERE id = ANY($1::uuid[])`, [created.advanceIds]).catch(() => {});
    }
    if (created.empId) {
      await pool.query(`DELETE FROM "${schema}".pay_employees WHERE id = $1`, [created.empId]).catch(() => {});
    }
    if (created.accountId) {
      await pool.query(`DELETE FROM "${schema}".cxp_payment_accounts WHERE id = $1`, [created.accountId]).catch(() => {});
    }
    if (created.staffId) {
      await pool.query(`DELETE FROM "${schema}".staff_profiles WHERE id = $1`, [created.staffId]).catch(() => {});
    }
  }
});

test('R2-06 Food Service: concurrencia PAY bloquea doble cobro, registra moneda real (VES) + propina, idempotencia, frena IDOR cross-mesa/sucursal y corrige endpoint 86', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { POST: tableActionsPost } = await import('@/app/api/tenant/[slug]/food-service/tables/[id]/actions/route');

  const schema = 'tenant_shopmarket';
  const ts = Date.now();
  const created = {
    staffId: '' as string,
    tableIds: [] as string[],
    ticketIds: [] as string[],
    orderIds: [] as string[],
  };

  try {
    const storesRes = await pool.query<{ id: string }>(
      `SELECT id FROM "${schema}".stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 2`
    );
    assert.ok(storesRes.rows.length >= 2, 'tenant_shopmarket requiere >= 2 sucursales activas para test cross-branch');
    const [storeAId, storeBId] = [storesRes.rows[0].id, storesRes.rows[1].id];

    const passHash = await hashPassword('FoodR206!2026');
    const staffRes = await pool.query<{ id: string; email: string; full_name: string }>(
      `INSERT INTO "${schema}".staff_profiles (
         full_name, email, role, password_hash, assigned_store_id, accessible_store_ids, is_active
       ) VALUES (
         'Manager Sede A R206', $1, 'MANAGER', $2, $3, ARRAY[$3]::uuid[], true
       ) RETURNING id, email, full_name`,
      [`mgr-r206-${ts}@test.local`, passHash, storeAId]
    );
    created.staffId = staffRes.rows[0].id;

    // Mesa A en Sede A con ticket OPEN + orden de $50
    const mesaARes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".fs_tables (store_id, label, seats, status, is_active)
       VALUES ($1, $2, 4, 'OCCUPIED', true) RETURNING id`,
      [storeAId, `R206-A-${ts}`]
    );
    const mesaAId = mesaARes.rows[0].id;
    created.tableIds.push(mesaAId);

    const ticketARes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".fs_table_tickets (table_id, opened_by, covers, status)
       VALUES ($1, $2, 2, 'OPEN') RETURNING id`,
      [mesaAId, created.staffId]
    );
    const ticketAId = ticketARes.rows[0].id;
    created.ticketIds.push(ticketAId);

    const ordARes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".orders (
         order_number, store_id, customer_name, customer_phone, status, delivery_type,
         subtotal_primary, tax_primary, total_primary, total_secondary, exchange_rate_applied
       ) VALUES (
         $1, $2, 'Mesa A R206', '04141234567', 'CONFIRMED', 'DINE_IN',
         50.00, 0.00, 50.00, 2750.00, 55.0000
       ) RETURNING id`,
      [`ORD-FS-A-${ts}`, storeAId]
    );
    const ordAId = ordARes.rows[0].id;
    created.orderIds.push(ordAId);
    await pool.query(
      `INSERT INTO "${schema}".fs_ticket_orders (ticket_id, order_id, round) VALUES ($1, $2, 1)`,
      [ticketAId, ordAId]
    );

    // Mesa B en Sede B con ticket OPEN y orden pendiente de validar
    const mesaBRes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".fs_tables (store_id, label, seats, status, is_active)
       VALUES ($1, $2, 4, 'PENDING_VALIDATION', true) RETURNING id`,
      [storeBId, `R206-B-${ts}`]
    );
    const mesaBId = mesaBRes.rows[0].id;
    created.tableIds.push(mesaBId);

    const ticketBRes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".fs_table_tickets (table_id, opened_by, covers, status)
       VALUES ($1, $2, 2, 'OPEN') RETURNING id`,
      [mesaBId, created.staffId]
    );
    const ticketBId = ticketBRes.rows[0].id;
    created.ticketIds.push(ticketBId);

    const ordBRes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".orders (
         order_number, store_id, customer_name, customer_phone, status, delivery_type,
         subtotal_primary, tax_primary, total_primary, total_secondary, exchange_rate_applied
       ) VALUES (
         $1, $2, 'Mesa B R206', '04147654321', 'CONFIRMED', 'DINE_IN',
         30.00, 0.00, 30.00, 1650.00, 55.0000
       ) RETURNING id`,
      [`ORD-FS-B-${ts}`, storeBId]
    );
    const ordBId = ordBRes.rows[0].id;
    created.orderIds.push(ordBId);
    await pool.query(
      `INSERT INTO "${schema}".fs_ticket_orders (ticket_id, order_id, round) VALUES ($1, $2, 1)`,
      [ticketBId, ordBId]
    );
    const payBRes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".payments (order_id, method, amount, currency, exchange_rate, reference_number, status)
       VALUES ($1, 'PAGO_MOVIL', 1650.00, 'VES', 55.0000, 'PM-B', 'PENDING') RETURNING id`,
      [ordBId]
    );
    const payBId = payBRes.rows[0].id;
    await pool.query(
      `INSERT INTO "${schema}".fs_bill_splits (ticket_id, split_no, label, amount_primary, amount_secondary, exchange_rate_applied, status, payment_id)
       VALUES ($1, 1, 'Pago B', 30.00, 1650.00, 55.0000, 'PENDING', $2)`,
      [ticketBId, payBId]
    );

    const token = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: created.staffId,
      email: staffRes.rows[0].email,
      fullName: staffRes.rows[0].full_name,
      role: 'MANAGER',
      tenantSlug: 'shopmarket',
      schemaName: schema,
      ver: 1,
    });

    // 1. Bloqueo IDOR cross-mesa/sucursal usando mesaAId pero ticketBId en PAY y VALIDATE_PAYMENT
    const idorPayReq = new NextRequest(`http://localhost/api/tenant/shopmarket/food-service/tables/${mesaAId}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'PAY',
        ticket_id: ticketBId,
        pay_mode: 'FULL',
        payment_method: 'CASH_USD',
        exchange_rate: 55.0,
      }),
    });
    const idorPayRes = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      tableActionsPost(idorPayReq, { params: Promise.resolve({ slug: 'shopmarket', id: mesaAId }) })
    );
    assert.equal(idorPayRes.status, 403);
    assert.match((await idorPayRes.json()).error, /no pertenece a esta mesa/i);

    const idorValReq = new NextRequest(`http://localhost/api/tenant/shopmarket/food-service/tables/${mesaAId}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'VALIDATE_PAYMENT',
        ticket_id: ticketBId,
        payment_id: payBId,
        approve: true,
      }),
    });
    const idorValRes = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      tableActionsPost(idorValReq, { params: Promise.resolve({ slug: 'shopmarket', id: mesaAId }) })
    );
    assert.equal(idorValRes.status, 403);
    assert.match((await idorValRes.json()).error, /no pertenece a esta mesa/i);

    // Confirmar también que rpc_fs_validate_table_payment rechaza payment_id ajeno al ticket
    await assert.rejects(
      () =>
        pool.query(
          `SELECT platform.rpc_fs_validate_table_payment($1, $2, $3, true, $4, NULL)`,
          [schema, ticketAId, payBId, created.staffId]
        ),
      /no pertenece a la comanda/i
    );

    // 2. Concurrencia PAY sobre Mesa A (PAGO_MOVIL con tasa 55 + propina $5): solo 1 debe cobrar
    const key1 = crypto.randomUUID();
    const key2 = crypto.randomUUID();
    const mkPayReq = (k: string) =>
      new NextRequest(`http://localhost/api/tenant/shopmarket/food-service/tables/${mesaAId}/actions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': k,
        },
        body: JSON.stringify({
          action: 'PAY',
          ticket_id: ticketAId,
          pay_mode: 'FULL',
          payment_method: 'PAGO_MOVIL',
          reference_number: 'PM-R206-99',
          exchange_rate: 55.0,
          tip_amount_primary: 5.0,
        }),
      });

    const [pRes1, pRes2] = await Promise.all([
      withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
        tableActionsPost(mkPayReq(key1), { params: Promise.resolve({ slug: 'shopmarket', id: mesaAId }) })
      ),
      withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
        tableActionsPost(mkPayReq(key2), { params: Promise.resolve({ slug: 'shopmarket', id: mesaAId }) })
      ),
    ]);
    const statuses = [pRes1.status, pRes2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 500], 'Solo 1 cobro concurrente sin clave compartida debe tener éxito');

    const winningKey = pRes1.status === 200 ? key1 : key2;
    const winBody = await (pRes1.status === 200 ? pRes1 : pRes2).json();
    assert.equal(winBody.result.ticket_status, 'CLOSED');
    assert.equal(winBody.result.payment_currency, 'VES');
    assert.equal(Number(winBody.result.tip_amount_primary), 5);

    // Verificar tabla payments (moneda real VES y (50+5)*55 = 3025.00 Bs) y fs_bill_splits (1 solo split)
    const dbPayRes = await pool.query<{ method: string; amount: string; currency: string }>(
      `SELECT method, amount, currency FROM "${schema}".payments WHERE order_id = $1`,
      [ordAId]
    );
    assert.equal(dbPayRes.rowCount, 1);
    assert.equal(dbPayRes.rows[0].currency, 'VES');
    assert.equal(Number(dbPayRes.rows[0].amount), 3025);

    const dbSplitRes = await pool.query<{ amount_primary: string; tip_amount_primary: string }>(
      `SELECT amount_primary, tip_amount_primary FROM "${schema}".fs_bill_splits WHERE ticket_id = $1`,
      [ticketAId]
    );
    assert.equal(dbSplitRes.rowCount, 1);
    assert.equal(Number(dbSplitRes.rows[0].amount_primary), 50);
    assert.equal(Number(dbSplitRes.rows[0].tip_amount_primary), 5);

    // Replay idempotente tras cierre con la clave ganadora
    const replayRes = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      tableActionsPost(mkPayReq(winningKey), { params: Promise.resolve({ slug: 'shopmarket', id: mesaAId }) })
    );
    assert.equal(replayRes.status, 200);
    const replayBody = await replayRes.json();
    assert.equal(replayBody.result.idempotent, true);

    // 3. Verificar corrección de endpoint 404 + paginación 86 (sin /catalog ni limit=500)
    const fsPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'app/t/[slug]/(admin)/admin/food-service/page.tsx'),
      'utf8'
    );
    const fsTab86Src = fs.readFileSync(
      path.resolve(process.cwd(), 'app/t/[slug]/(admin)/admin/food-service/food-service-86-tab.tsx'),
      'utf8'
    );
    assert.equal(fsPageSrc.includes('/catalog?limit='), false);
    assert.equal(fsPageSrc.includes('limit=500'), false);
    assert.equal(fsTab86Src.includes('/catalog?limit='), false);
    assert.equal(fsTab86Src.includes('/pos/products?'), true);
    assert.match(fsTab86Src, /limit:\s*'48'/);
    assert.match(fsTab86Src, /skip_meta:\s*'1'/);
  } finally {
    if (created.ticketIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".fs_bill_splits WHERE ticket_id = ANY($1::uuid[])`, [created.ticketIds]).catch(() => {});
      await pool.query(`DELETE FROM "${schema}".fs_ticket_orders WHERE ticket_id = ANY($1::uuid[])`, [created.ticketIds]).catch(() => {});
    }
    if (created.orderIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".payments WHERE order_id = ANY($1::uuid[])`, [created.orderIds]).catch(() => {});
    }
    if (created.ticketIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".fs_table_tickets WHERE id = ANY($1::uuid[])`, [created.ticketIds]).catch(() => {});
    }
    if (created.orderIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".orders WHERE id = ANY($1::uuid[])`, [created.orderIds]).catch(() => {});
    }
    if (created.tableIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".fs_tables WHERE id = ANY($1::uuid[])`, [created.tableIds]).catch(() => {});
    }
    if (created.staffId) {
      await pool.query(`DELETE FROM "${schema}".staff_profiles WHERE id = $1`, [created.staffId]).catch(() => {});
    }
  }
});

test('R2-06b Food Service lifecycle: OPEN idempotente, MOVE_TABLE con lock ordenado, EQUAL multi-split USD+VES sin multiplicar propina, VALIDATE_PAYMENT y RELEASE_EMPTY', async () => {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, hashPassword, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const { POST: tableActionsPost } = await import('@/app/api/tenant/[slug]/food-service/tables/[id]/actions/route');

  const schema = 'tenant_shopmarket';
  const ts = Date.now();
  const created = {
    staffId: '' as string,
    tableIds: [] as string[],
    ticketIds: [] as string[],
    orderIds: [] as string[],
  };

  try {
    const storeRes = await pool.query<{ id: string }>(
      `SELECT id FROM "${schema}".stores WHERE is_active = true ORDER BY is_default DESC, created_at ASC LIMIT 1`
    );
    const storeId = storeRes.rows[0].id;
    const passHash = await hashPassword('FoodR206b!2026');
    const staffRes = await pool.query<{ id: string; email: string; full_name: string }>(
      `INSERT INTO "${schema}".staff_profiles (
         full_name, email, role, password_hash, assigned_store_id, accessible_store_ids, is_active
       ) VALUES (
         'Owner FS R206b', $1, 'OWNER', $2, $3, ARRAY[$3]::uuid[], true
       ) RETURNING id, email, full_name`,
      [`owner-r206b-${ts}@test.local`, passHash, storeId]
    );
    created.staffId = staffRes.rows[0].id;

    const mesa1Res = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".fs_tables (store_id, label, seats, status, is_active)
       VALUES ($1, $2, 4, 'FREE', true) RETURNING id`,
      [storeId, `R206B-M1-${ts}`]
    );
    const mesa2Res = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".fs_tables (store_id, label, seats, status, is_active)
       VALUES ($1, $2, 4, 'FREE', true) RETURNING id`,
      [storeId, `R206B-M2-${ts}`]
    );
    const mesa1Id = mesa1Res.rows[0].id;
    const mesa2Id = mesa2Res.rows[0].id;
    created.tableIds.push(mesa1Id, mesa2Id);

    const token = createSignedSessionToken({
      kind: 'tenant_staff',
      staffId: created.staffId,
      email: staffRes.rows[0].email,
      fullName: staffRes.rows[0].full_name,
      role: 'OWNER',
      tenantSlug: 'shopmarket',
      schemaName: schema,
      ver: 1,
    });

    // 1. OPEN con idempotency-key y replay
    const openKey = crypto.randomUUID();
    const mkOpenReq = () =>
      new NextRequest(`http://localhost/api/tenant/shopmarket/food-service/tables/${mesa1Id}/actions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': openKey,
        },
        body: JSON.stringify({ action: 'OPEN', covers: 3, notes: 'Terrace R206b' }),
      });

    const o1 = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      tableActionsPost(mkOpenReq(), { params: Promise.resolve({ slug: 'shopmarket', id: mesa1Id }) })
    );
    assert.equal(o1.status, 200);
    const o1Body = await o1.json();
    const ticketId = o1Body.result.ticket_id as string;
    created.ticketIds.push(ticketId);

    const o2 = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      tableActionsPost(mkOpenReq(), { params: Promise.resolve({ slug: 'shopmarket', id: mesa1Id }) })
    );
    assert.equal(o2.status, 200);
    const o2Body = await o2.json();
    assert.equal(o2Body.result.idempotent, true);
    assert.equal(o2Body.result.ticket_id, ticketId);

    // Asociar orden de $40 y trasladar M1 -> M2
    const ordRes = await pool.query<{ id: string }>(
      `INSERT INTO "${schema}".orders (
         order_number, store_id, customer_name, customer_phone, status, delivery_type,
         subtotal_primary, tax_primary, total_primary, total_secondary, exchange_rate_applied
       ) VALUES (
         $1, $2, 'Split Client R206b', '04145551234', 'CONFIRMED', 'DINE_IN',
         40.00, 0.00, 40.00, 2200.00, 55.0000
       ) RETURNING id`,
      [`ORD-FS-B2-${ts}`, storeId]
    );
    const ordId = ordRes.rows[0].id;
    created.orderIds.push(ordId);
    await pool.query(
      `INSERT INTO "${schema}".fs_ticket_orders (ticket_id, order_id, round) VALUES ($1, $2, 1)`,
      [ticketId, ordId]
    );

    // 2. MOVE_TABLE M1 -> M2
    const mvReq = new NextRequest(`http://localhost/api/tenant/shopmarket/food-service/tables/${mesa1Id}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'MOVE_TABLE', to_table_id: mesa2Id }),
    });
    const mvRes = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      tableActionsPost(mvReq, { params: Promise.resolve({ slug: 'shopmarket', id: mesa1Id }) })
    );
    assert.equal(mvRes.status, 200);
    assert.equal((await mvRes.json()).result.to_table_id, mesa2Id);

    // 3. PAY EQUAL multi-split (split 1 CASH_USD $20 + propina $4, split 2 PAGO_MOVIL pendiente $20 VES a tasa 55) + replay
    const splitPayKey = crypto.randomUUID();
    const mkSplitPayReq = () =>
      new NextRequest(`http://localhost/api/tenant/shopmarket/food-service/tables/${mesa2Id}/actions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': splitPayKey,
        },
        body: JSON.stringify({
          action: 'PAY',
          ticket_id: ticketId,
          pay_mode: 'EQUAL',
          tip_amount_primary: 4.0,
          exchange_rate: 55.0,
          splits: [
            {
              split_no: 1,
              label: 'Parte 1 USD',
              amount_primary: 20.0,
              method: 'CASH_USD',
              reference: 'CASH-1',
            },
            {
              split_no: 2,
              label: 'Parte 2 VES',
              amount_primary: 20.0,
              method: 'PAGO_MOVIL',
              reference: 'PM-SPLIT-2',
              mark_pending: true,
            },
          ],
        }),
      });

    const sp1 = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      tableActionsPost(mkSplitPayReq(), { params: Promise.resolve({ slug: 'shopmarket', id: mesa2Id }) })
    );
    assert.equal(sp1.status, 200);
    const sp1Body = await sp1.json();
    assert.equal(sp1Body.result.table_status, 'PENDING_VALIDATION');
    assert.equal(sp1Body.result.ticket_status, 'OPEN');
    assert.equal(Number(sp1Body.result.tip_amount_primary), 4);

    // Verificar monedas reales y propina sin duplicación en splits
    const splitPays = await pool.query<{ method: string; amount: string; currency: string; status: string }>(
      `SELECT method, amount, currency, status FROM "${schema}".payments WHERE order_id = $1 ORDER BY method ASC`,
      [ordId]
    );
    assert.equal(splitPays.rowCount, 2);
    const usdPay = splitPays.rows.find((p) => p.method === 'CASH_USD');
    const vesPay = splitPays.rows.find((p) => p.method === 'PAGO_MOVIL');
    assert.equal(usdPay?.currency, 'USD');
    assert.equal(Number(usdPay?.amount), 24);
    assert.equal(vesPay?.currency, 'VES');
    assert.equal(Number(vesPay?.amount), 1100);
    assert.equal(vesPay?.status, 'PENDING');

    const spReplay = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      tableActionsPost(mkSplitPayReq(), { params: Promise.resolve({ slug: 'shopmarket', id: mesa2Id }) })
    );
    assert.equal(spReplay.status, 200);
    assert.equal((await spReplay.json()).result.idempotent, true);

    // 4. RELEASE_EMPTY debe rechazar M2 (tiene pedido y splits), pero permitir liberar M1 tras abrirla vacía
    await assert.rejects(
      () => pool.query(`SELECT platform.rpc_fs_release_empty_table($1, $2)`, [schema, mesa2Id]),
      /no puede liberarse vacía/i
    );
    const openEmpty = await pool.query<{ result: { ticket_id: string } }>(
      `SELECT platform.rpc_fs_open_table($1, $2, $3, 1, 'Temp vacía', NULL) AS result`,
      [schema, mesa1Id, created.staffId]
    );
    created.ticketIds.push(openEmpty.rows[0].result.ticket_id);
    const relOk = await pool.query<{ result: { status: string } }>(
      `SELECT platform.rpc_fs_release_empty_table($1, $2) AS result`,
      [schema, mesa1Id]
    );
    assert.equal(relOk.rows[0].result.status, 'FREE');

    // 5. VALIDATE_PAYMENT aprueba el Pago Móvil pendiente y cierra ticket + libera mesa M2
    const pendingPayRow = await pool.query<{ payment_id: string }>(
      `SELECT payment_id FROM "${schema}".fs_bill_splits WHERE ticket_id = $1 AND status = 'PENDING' LIMIT 1`,
      [ticketId]
    );
    const valReq = new NextRequest(`http://localhost/api/tenant/shopmarket/food-service/tables/${mesa2Id}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'VALIDATE_PAYMENT',
        ticket_id: ticketId,
        payment_id: pendingPayRow.rows[0].payment_id,
        approve: true,
      }),
    });
    const valRes = await withNextRequestCookies(`${STAFF_SESSION_COOKIE}=${token}`, () =>
      tableActionsPost(valReq, { params: Promise.resolve({ slug: 'shopmarket', id: mesa2Id }) })
    );
    assert.equal(valRes.status, 200);
    const valBody = await valRes.json();
    assert.equal(valBody.result.table_status, 'FREE');
    assert.equal(Number(valBody.result.remaining_primary), 0);

    const tkFinal = await pool.query<{ status: string }>(
      `SELECT status FROM "${schema}".fs_table_tickets WHERE id = $1`,
      [ticketId]
    );
    assert.equal(tkFinal.rows[0].status, 'CLOSED');
  } finally {
    if (created.ticketIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".fs_bill_splits WHERE ticket_id = ANY($1::uuid[])`, [created.ticketIds]).catch(() => {});
      await pool.query(`DELETE FROM "${schema}".fs_ticket_orders WHERE ticket_id = ANY($1::uuid[])`, [created.ticketIds]).catch(() => {});
    }
    if (created.orderIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".payments WHERE order_id = ANY($1::uuid[])`, [created.orderIds]).catch(() => {});
    }
    if (created.ticketIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".fs_table_tickets WHERE id = ANY($1::uuid[])`, [created.ticketIds]).catch(() => {});
    }
    if (created.orderIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".orders WHERE id = ANY($1::uuid[])`, [created.orderIds]).catch(() => {});
    }
    if (created.tableIds.length > 0) {
      await pool.query(`DELETE FROM "${schema}".fs_tables WHERE id = ANY($1::uuid[])`, [created.tableIds]).catch(() => {});
    }
    if (created.staffId) {
      await pool.query(`DELETE FROM "${schema}".staff_profiles WHERE id = $1`, [created.staffId]).catch(() => {});
    }
  }
});
