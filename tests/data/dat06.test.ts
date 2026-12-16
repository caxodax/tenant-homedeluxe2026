import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-dat06-test-key';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

async function getTenantAuth(slug: 'shopmarket' | 'homedeluxe2026') {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');
  const schema = `tenant_${slug}`;

  const [tenantRes, staffRes, storeRes, quotaRes] = await Promise.all([
    pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1`, [slug]),
    pool.query<{
      id: string;
      email: string;
      full_name: string;
      role: string;
      token_version: number;
    }>(
      `SELECT id, email, full_name, role, COALESCE(token_version, 1)::int AS token_version
       FROM "${schema}".staff_profiles
       WHERE is_active = true AND role = 'OWNER'
       LIMIT 1`
    ),
    pool.query<{ id: string }>(
      `SELECT id FROM "${schema}".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
    ),
    pool.query<{ orders_this_month: number }>(
      `SELECT orders_this_month FROM platform.tenant_quota_usage
       WHERE tenant_id = (SELECT id FROM platform.tenants WHERE slug = $1 LIMIT 1)`,
      [slug]
    ),
  ]);

  const tenantId = tenantRes.rows[0].id;
  const staff = staffRes.rows[0];
  const storeId = storeRes.rows[0].id;
  const ordersThisMonthBefore = Number(quotaRes.rows[0]?.orders_this_month || 0);
  const token = createSignedSessionToken({
    kind: 'tenant_staff',
    staffId: staff.id,
    email: staff.email,
    fullName: staff.full_name,
    role: staff.role,
    tenantSlug: slug,
    schemaName: schema,
    ver: staff.token_version,
  });

  return {
    pool,
    tenantId,
    schema,
    staff,
    storeId,
    ordersThisMonthBefore,
    cookie: `${STAFF_SESSION_COOKIE}=${token}`,
  };
}

test('DAT-06 (1/6): Storefront createStorefrontOrder idempotente ante envío duplicado', async () => {
  const { pool, tenantId, storeId, ordersThisMonthBefore } = await getTenantAuth('shopmarket');
  const prevTurnstile = process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_SECRET_KEY;

  const { createStorefrontOrder } = await import('@/app/actions/storefront/create-order');

  const prodRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".products (name, slug, price_primary, track_inventory, current_stock, is_active, is_tax_exempt)
     VALUES ('Producto Idemp Storefront DAT06', $1, 12.00, true, 15.000, true, true)
     RETURNING id`,
    [`prod-dat06-sf-${Date.now().toString(36)}`]
  );
  const productId = prodRes.rows[0].id;
  await pool.query(
    `INSERT INTO "tenant_shopmarket".inventory (store_id, product_id, variant_id, quantity, min_quantity)
     VALUES ($1, $2, NULL, 15.000, 5.000)`,
    [storeId, productId]
  );

  const phone = `0414${String(Date.now()).slice(-7)}`;
  const idempotencyKey = crypto.randomUUID();
  let createdOrderId: string | null = null;

  try {
    const payload = {
      slug: 'shopmarket',
      customer_name: 'Cliente Idempotente Vitrina',
      customer_phone: phone,
      customer_id_number: 'V22111222',
      payment_method: 'CASH_USD',
      delivery_type: 'PICKUP' as const,
      store_id: storeId,
      delivery_gps_consent: false,
      idempotency_key: idempotencyKey,
      items: [
        {
          product_id: productId,
          product_name: 'Producto Idemp Storefront DAT06',
          quantity: 2,
          unit_price_primary: 12.0,
        },
      ],
    };

    const res1 = await createStorefrontOrder(payload);
    assert.equal(res1.success, true, `1er envío falló: ${res1.error}`);
    assert.equal(res1.idempotent, false);
    createdOrderId = res1.orderId || null;

    const res2 = await createStorefrontOrder(payload);
    assert.equal(res2.success, true, `2do envío falló: ${res2.error}`);
    assert.equal(res2.idempotent, true);
    assert.equal(res2.orderId, res1.orderId);
    assert.equal(res2.orderNumber, res1.orderNumber);

    const [ordCnt, invRes] = await Promise.all([
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".orders WHERE idempotency_key = $1`,
        [idempotencyKey]
      ),
      pool.query<{ quantity: string }>(
        `SELECT quantity FROM "tenant_shopmarket".inventory WHERE store_id = $1 AND product_id = $2`,
        [storeId, productId]
      ),
    ]);
    assert.equal(ordCnt.rows[0]?.cnt, 1);
    assert.equal(Number(invRes.rows[0]?.quantity), 13, 'El stock debe descontarse 1 sola vez (15 - 2 = 13)');
  } finally {
    if (prevTurnstile !== undefined) process.env.TURNSTILE_SECRET_KEY = prevTurnstile;
    if (createdOrderId) {
      await pool.query(`DELETE FROM "tenant_shopmarket".audit_logs WHERE entity = 'order' AND entity_id = $1`, [createdOrderId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".payments WHERE order_id = $1`, [createdOrderId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".order_items WHERE order_id = $1`, [createdOrderId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".orders WHERE id = $1`, [createdOrderId]).catch(() => {});
    }
    await pool.query(`DELETE FROM "tenant_shopmarket".customers WHERE phone = $1`, [phone]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".inventory_movements WHERE product_id = $1`, [productId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".inventory WHERE product_id = $1`, [productId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".products WHERE id = $1`, [productId]).catch(() => {});
    await pool.query(
      `UPDATE platform.tenant_quota_usage SET orders_this_month = $2 WHERE tenant_id = $1`,
      [tenantId, ordersThisMonthBefore]
    ).catch(() => {});
  }
});

test('DAT-06 (2/6): POST /api/admin/[slug]/cxc/payments idempotente ante reintento incluso tras SETTLED', async () => {
  const { pool, cookie } = await getTenantAuth('shopmarket');
  const { POST: cxcPayPost } = await import('@/app/api/admin/[slug]/cxc/payments/route');

  const phone = `0412${String(Date.now()).slice(-7)}`;
  const custRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".customers (name, phone) VALUES ('Cliente CxC DAT06', $1) RETURNING id`,
    [phone]
  );
  const custId = custRes.rows[0].id;

  const accRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".cxc_accounts (
       account_number, customer_id, account_type,
       original_amount_primary, down_payment_primary, financed_amount_primary, balance_primary,
       original_amount_usd, financed_amount_usd, balance_usd,
       term_days, due_date, status
     ) VALUES (
       $1, $2, 'DIRECT_CREDIT',
       50.00, 0.00, 50.00, 50.00,
       50.00, 50.00, 50.00,
       15, CURRENT_DATE + 15, 'CURRENT'
     ) RETURNING id`,
    [`CXC-DAT06-${Date.now().toString(36).slice(-5)}`, custId]
  );
  const accountId = accRes.rows[0].id;
  const idempotencyKey = crypto.randomUUID();

  try {
    const callPay = () => {
      const req = new NextRequest('http://localhost/api/admin/shopmarket/cxc/payments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          account_id: accountId,
          amount_primary: 50,
          currency: 'USD',
          exchange_rate_applied: 1,
          payment_method: 'DIVISAS',
          idempotency_key: idempotencyKey,
        }),
      });
      return withNextRequestCookies(
        cookie,
        () => cxcPayPost(req, { params: Promise.resolve({ slug: 'shopmarket' }) }),
        '/api/admin/shopmarket/cxc/payments'
      );
    };

    const r1 = await callPay();
    assert.equal(r1.status, 200);
    const j1 = (await r1.json()) as { success: boolean; receipt_number: string; is_settled: boolean };
    assert.equal(j1.success, true);
    assert.equal(j1.is_settled, true);

    const r2 = await callPay();
    assert.equal(r2.status, 200);
    const j2 = (await r2.json()) as {
      success: boolean;
      idempotent?: boolean;
      receipt_number: string;
      balance_after_primary: number;
    };
    assert.equal(j2.success, true);
    assert.equal(j2.idempotent, true);
    assert.equal(j2.receipt_number, j1.receipt_number);
    assert.equal(Number(j2.balance_after_primary), 0);

    const [payCnt, accAfter] = await Promise.all([
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".cxc_payments WHERE account_id = $1`,
        [accountId]
      ),
      pool.query<{ balance_primary: string; status: string }>(
        `SELECT balance_primary, status FROM "tenant_shopmarket".cxc_accounts WHERE id = $1`,
        [accountId]
      ),
    ]);
    assert.equal(payCnt.rows[0]?.cnt, 1);
    assert.equal(Number(accAfter.rows[0]?.balance_primary), 0);
    assert.equal(accAfter.rows[0]?.status, 'SETTLED');
  } finally {
    await pool.query(`DELETE FROM "tenant_shopmarket".cxc_payments WHERE account_id = $1`, [accountId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".cxc_accounts WHERE id = $1`, [accountId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".customers WHERE id = $1`, [custId]).catch(() => {});
  }
});

test('DAT-06 (3/6): POST /api/admin/[slug]/cxp/payments idempotente sin duplicar pago ni asiento en ledger', async () => {
  const { pool, cookie } = await getTenantAuth('homedeluxe2026');
  const { POST: cxpPayPost } = await import('@/app/api/admin/[slug]/cxp/payments/route');

  const supRes = await pool.query<{ id: string }>(`SELECT id FROM "tenant_homedeluxe2026".cxp_suppliers LIMIT 1`);
  const supplierId = supRes.rows[0].id;

  const accRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_homedeluxe2026".cxp_payment_accounts
       (name, type, currency, is_default, is_active, track_running_balance, current_balance_original, current_balance_primary)
     VALUES ('Cuenta DAT06 Temp', 'BANK', 'USD', false, true, true, 500.00, 500.00)
     RETURNING id`
  );
  const accountId = accRes.rows[0].id;

  const billRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_homedeluxe2026".cxp_bills (
       internal_number, supplier_id, due_date,
       total_primary, total_usd, balance_primary, balance_usd, status
     ) VALUES ($1, $2, CURRENT_DATE + 15, 40.00, 40.00, 40.00, 40.00, 'OPEN')
     RETURNING id`,
    [`BILL-DAT06-${Date.now().toString(36).slice(-5)}`, supplierId]
  );
  const billId = billRes.rows[0].id;
  const idempotencyKey = crypto.randomUUID();
  let paymentId: string | null = null;

  try {
    const callPay = () => {
      const req = new NextRequest('http://localhost/api/admin/homedeluxe2026/cxp/payments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          bill_id: billId,
          account_id: accountId,
          currency: 'USD',
          original_amount: 40,
          amount_primary: 40,
          exchange_rate: 1,
          idempotency_key: idempotencyKey,
        }),
      });
      return withNextRequestCookies(
        cookie,
        () => cxpPayPost(req, { params: Promise.resolve({ slug: 'homedeluxe2026' }) }),
        '/api/admin/homedeluxe2026/cxp/payments'
      );
    };

    const r1 = await callPay();
    assert.equal(r1.status, 201);
    const j1 = (await r1.json()) as {
      success: boolean;
      idempotent: boolean;
      payment: { payment_id: string; payment_number: string };
    };
    assert.equal(j1.success, true);
    assert.equal(j1.idempotent, false);
    paymentId = j1.payment.payment_id;

    const r2 = await callPay();
    assert.equal(r2.status, 200);
    const j2 = (await r2.json()) as {
      success: boolean;
      idempotent: boolean;
      payment: { payment_id: string; payment_number: string };
    };
    assert.equal(j2.success, true);
    assert.equal(j2.idempotent, true);
    assert.equal(j2.payment.payment_id, j1.payment.payment_id);
    assert.equal(j2.payment.payment_number, j1.payment.payment_number);

    const [payCnt, ledgerCnt, billAfter, accAfter] = await Promise.all([
      pool.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM "tenant_homedeluxe2026".cxp_payments WHERE bill_id = $1`, [billId]),
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM "tenant_homedeluxe2026".treasury_account_ledger
         WHERE reference_type = 'cxp_payment' AND reference_id = $1`,
        [paymentId]
      ),
      pool.query<{ balance_primary: string; status: string }>(
        `SELECT balance_primary, status FROM "tenant_homedeluxe2026".cxp_bills WHERE id = $1`,
        [billId]
      ),
      pool.query<{ current_balance_primary: string }>(
        `SELECT current_balance_primary FROM "tenant_homedeluxe2026".cxp_payment_accounts WHERE id = $1`,
        [accountId]
      ),
    ]);
    assert.equal(payCnt.rows[0]?.cnt, 1);
    assert.equal(ledgerCnt.rows[0]?.cnt, 1);
    assert.equal(Number(billAfter.rows[0]?.balance_primary), 0);
    assert.equal(billAfter.rows[0]?.status, 'PAID');
    assert.equal(Number(accAfter.rows[0]?.current_balance_primary), 460);
  } finally {
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".treasury_account_ledger WHERE account_id = $1`, [accountId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".cxp_payments WHERE bill_id = $1`, [billId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".cxp_bills WHERE id = $1`, [billId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".cxp_payment_accounts WHERE id = $1`, [accountId]).catch(() => {});
  }
});

test('DAT-06 (4/6): POST /api/tenant/[slug]/appointments/bookings idempotente ante envío duplicado', async () => {
  const { pool, tenantId, storeId } = await getTenantAuth('homedeluxe2026');
  const { POST: publicBookPost } = await import('@/app/api/tenant/[slug]/appointments/bookings/route');

  const prevPlugin = await pool.query<{ is_active: boolean }>(
    `SELECT is_active FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'appointments_booking' LIMIT 1`,
    [tenantId]
  );
  const hadPluginRow = (prevPlugin.rowCount || 0) > 0;
  const wasPluginActive = Boolean(prevPlugin.rows[0]?.is_active);

  const hasAppt = await pool.query<{ tbl: string | null }>(
    `SELECT to_regclass('tenant_homedeluxe2026.appt_bookings')::text AS tbl`
  );
  if (!hasAppt.rows[0]?.tbl) {
    await pool.query(`SELECT platform.rpc_install_plugin_tables('tenant_homedeluxe2026', 'appointments_booking')`);
  }
  await pool.query(
    `INSERT INTO platform.tenant_plugins (tenant_id, plugin_id, is_active, config)
     VALUES ($1, 'appointments_booking', true, '{}'::jsonb)
     ON CONFLICT (tenant_id, plugin_id) DO UPDATE SET is_active = true`,
    [tenantId]
  );

  const suffix = Date.now().toString(36);
  const specRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_homedeluxe2026".appt_specialties (name, slug) VALUES ('Esp DAT06', $1) RETURNING id`,
    [`esp-dat06-${suffix}`]
  );
  const specId = specRes.rows[0].id;
  const svcRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_homedeluxe2026".appt_services
       (specialty_id, name, slug, duration_minutes, price_primary, deposit_mode, deposit_value, is_public_bookable, is_active)
     VALUES ($1, 'Servicio DAT06', $2, 30, 25.00, 'NONE', 0.00, true, true) RETURNING id`,
    [specId, `svc-dat06-${suffix}`]
  );
  const serviceId = svcRes.rows[0].id;
  const resRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_homedeluxe2026".appt_resources (resource_type, primary_store_id, display_name, capacity, is_public_selectable, is_active)
     VALUES ('STAFF', $1, 'Dr DAT06', 1, true, true) RETURNING id`,
    [storeId]
  );
  const resourceId = resRes.rows[0].id;
  await pool.query(
    `INSERT INTO "tenant_homedeluxe2026".appt_resource_services (resource_id, service_id, is_active) VALUES ($1, $2, true)`,
    [resourceId, serviceId]
  );
  await pool.query(
    `INSERT INTO "tenant_homedeluxe2026".appt_schedules (resource_id, store_id, day_of_week, start_time, end_time, slot_step_minutes, is_active)
     SELECT $1, $2, d, '00:00'::time, '23:59'::time, 30, true FROM generate_series(0, 6) AS d`,
    [resourceId, storeId]
  );

  const tomorrow = new Date(Date.now() + 2 * 86400_000);
  tomorrow.setUTCHours(17, 0, 0, 0);
  const phone = `0414${String(Date.now()).slice(-7)}`;
  const idempotencyKey = crypto.randomUUID();
  let bookingId: string | null = null;

  try {
    const body = {
      store_id: storeId,
      service_id: serviceId,
      primary_resource_id: resourceId,
      starts_at: tomorrow.toISOString(),
      customer_name: 'Paciente Idempotente DAT06',
      customer_phone: phone,
      customer_id_number: '24555666',
      idempotency_key: idempotencyKey,
    };
    const callBook = () =>
      publicBookPost(
        new NextRequest('http://localhost/api/tenant/homedeluxe2026/appointments/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ slug: 'homedeluxe2026' }) }
      );

    const r1 = await callBook();
    assert.equal(r1.status, 201);
    const j1 = (await r1.json()) as { success: boolean; idempotent: boolean; booking: { id: string; booking_code: string } };
    assert.equal(j1.success, true);
    assert.equal(j1.idempotent, false);
    bookingId = j1.booking.id;

    const r2 = await callBook();
    assert.equal(r2.status, 200);
    const j2 = (await r2.json()) as { success: boolean; idempotent: boolean; booking: { id: string; booking_code: string } };
    assert.equal(j2.success, true);
    assert.equal(j2.idempotent, true);
    assert.equal(j2.booking.id, j1.booking.id);
    assert.equal(j2.booking.booking_code, j1.booking.booking_code);

    const cntRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "tenant_homedeluxe2026".appt_bookings WHERE idempotency_key = $1`,
      [idempotencyKey]
    );
    assert.equal(cntRes.rows[0]?.cnt, 1);
  } finally {
    if (bookingId) {
      await pool.query(`DELETE FROM "tenant_homedeluxe2026".appt_bookings WHERE id = $1`, [bookingId]).catch(() => {});
    }
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".customers WHERE phone = $1`, [phone]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".appt_schedules WHERE resource_id = $1`, [resourceId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".appt_resource_services WHERE resource_id = $1`, [resourceId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".appt_resources WHERE id = $1`, [resourceId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".appt_services WHERE id = $1`, [serviceId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_homedeluxe2026".appt_specialties WHERE id = $1`, [specId]).catch(() => {});
    if (hadPluginRow) {
      await pool.query(
        `UPDATE platform.tenant_plugins SET is_active = $2 WHERE tenant_id = $1 AND plugin_id = 'appointments_booking'`,
        [tenantId, wasPluginActive]
      ).catch(() => {});
    } else {
      await pool.query(
        `DELETE FROM platform.tenant_plugins WHERE tenant_id = $1 AND plugin_id = 'appointments_booking'`,
        [tenantId]
      ).catch(() => {});
    }
  }
});

test('DAT-06 (5/6): POST /api/tenant/[slug]/food-service/tables/[id]/order idempotente en Ronda 1 y Ronda 2', async () => {
  const { pool, tenantId, storeId, ordersThisMonthBefore, cookie } = await getTenantAuth('shopmarket');
  const { POST: tableOrderPost } = await import('@/app/api/tenant/[slug]/food-service/tables/[id]/order/route');

  const label = `D06-${Date.now().toString(36).slice(-5)}`;
  const tblRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".fs_tables (store_id, label, seats, status, is_active)
     VALUES ($1, $2, 4, 'FREE', true) RETURNING id`,
    [storeId, label]
  );
  const tableId = tblRes.rows[0].id;

  const prodRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".products (name, slug, price_primary, track_inventory, current_stock, is_active)
     VALUES ('Plato Idemp DAT06', $1, 9.00, true, 30.000, true) RETURNING id`,
    [`plato-dat06-${Date.now().toString(36)}`]
  );
  const productId = prodRes.rows[0].id;
  await pool.query(
    `INSERT INTO "tenant_shopmarket".inventory (store_id, product_id, variant_id, quantity, min_quantity)
     VALUES ($1, $2, NULL, 30.000, 5.000)`,
    [storeId, productId]
  );

  const k1 = crypto.randomUUID();
  const k2 = crypto.randomUUID();
  const orderIds: string[] = [];
  let ticketId: string | null = null;

  try {
    const sendRound = (qty: number, key: string) => {
      const req = new NextRequest(`http://localhost/api/tenant/shopmarket/food-service/tables/${tableId}/order`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          items: [{ product_id: productId, product_name: 'Plato Idemp DAT06', quantity: qty }],
          covers: 2,
          idempotency_key: key,
        }),
      });
      return withNextRequestCookies(
        cookie,
        () => tableOrderPost(req, { params: Promise.resolve({ slug: 'shopmarket', id: tableId }) }),
        `/api/tenant/shopmarket/food-service/tables/${tableId}/order`
      );
    };

    // Ronda 1 + reintento
    const r1a = await sendRound(2, k1);
    assert.equal(r1a.status, 200);
    const j1a = (await r1a.json()) as { idempotent: boolean; ticket_id: string; order_id: string; order_number: string; round: number };
    assert.equal(j1a.idempotent, false);
    assert.equal(j1a.round, 1);
    ticketId = j1a.ticket_id;
    orderIds.push(j1a.order_id);

    const r1b = await sendRound(2, k1);
    assert.equal(r1b.status, 200);
    const j1b = (await r1b.json()) as { idempotent: boolean; ticket_id: string; order_id: string; order_number: string; round: number };
    assert.equal(j1b.idempotent, true);
    assert.equal(j1b.order_id, j1a.order_id);
    assert.equal(j1b.ticket_id, j1a.ticket_id);
    assert.equal(j1b.round, 1);

    // Ronda 2 + reintento sobre mesa ya abierta
    const r2a = await sendRound(3, k2);
    assert.equal(r2a.status, 200);
    const j2a = (await r2a.json()) as { idempotent: boolean; ticket_id: string; order_id: string; round: number };
    assert.equal(j2a.idempotent, false);
    assert.equal(j2a.ticket_id, ticketId);
    assert.equal(j2a.round, 2);
    orderIds.push(j2a.order_id);

    const r2b = await sendRound(3, k2);
    assert.equal(r2b.status, 200);
    const j2b = (await r2b.json()) as { idempotent: boolean; ticket_id: string; order_id: string; round: number };
    assert.equal(j2b.idempotent, true);
    assert.equal(j2b.order_id, j2a.order_id);
    assert.equal(j2b.ticket_id, ticketId);
    assert.equal(j2b.round, 2);

    const [kdsCnt, invRes] = await Promise.all([
      pool.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".fs_kitchen_tickets WHERE ticket_id = $1`, [ticketId]),
      pool.query<{ quantity: string }>(
        `SELECT quantity FROM "tenant_shopmarket".inventory WHERE store_id = $1 AND product_id = $2`,
        [storeId, productId]
      ),
    ]);
    assert.equal(kdsCnt.rows[0]?.cnt, 2, '1 ticket KDS por cada ronda única');
    assert.equal(Number(invRes.rows[0]?.quantity), 25, 'Stock descontado una vez por ronda: 30 - 2 - 3 = 25');
  } finally {
    if (ticketId) {
      await pool.query(
        `DELETE FROM "tenant_shopmarket".fs_kitchen_ticket_items WHERE kitchen_ticket_id IN (SELECT id FROM "tenant_shopmarket".fs_kitchen_tickets WHERE ticket_id = $1)`,
        [ticketId]
      ).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".fs_kitchen_tickets WHERE ticket_id = $1`, [ticketId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".fs_ticket_orders WHERE ticket_id = $1`, [ticketId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".fs_table_tickets WHERE id = $1`, [ticketId]).catch(() => {});
    }
    if (orderIds.length > 0) {
      await pool.query(`DELETE FROM "tenant_shopmarket".audit_logs WHERE entity = 'order' AND entity_id = ANY($1::uuid[])`, [orderIds]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".order_items WHERE order_id = ANY($1::uuid[])`, [orderIds]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".orders WHERE id = ANY($1::uuid[])`, [orderIds]).catch(() => {});
    }
    await pool.query(`DELETE FROM "tenant_shopmarket".inventory_movements WHERE product_id = $1`, [productId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".inventory WHERE product_id = $1`, [productId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".products WHERE id = $1`, [productId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".fs_tables WHERE id = $1`, [tableId]).catch(() => {});
    await pool.query(
      `UPDATE platform.tenant_quota_usage SET orders_this_month = $2 WHERE tenant_id = $1`,
      [tenantId, ordersThisMonthBefore]
    ).catch(() => {});
  }
});

test('DAT-06 (6/6): POST /api/tenant/[slug]/transfers idempotente sin doble despacho de stock', async () => {
  const { pool, storeId, cookie } = await getTenantAuth('shopmarket');
  const { POST: transferPost } = await import('@/app/api/tenant/[slug]/transfers/route');

  const destRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".stores (name, code, address, store_type, is_active)
     VALUES ('Sucursal Destino DAT06', $1, 'Av. Prueba', 'STORE', true)
     RETURNING id`,
    [`DST-${Date.now().toString(36).slice(-5).toUpperCase()}`]
  );
  const destStoreId = destRes.rows[0].id;

  const prodRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".products (name, slug, price_primary, track_inventory, current_stock, is_active)
     VALUES ('Producto Traslado DAT06', $1, 10.00, true, 20.000, true) RETURNING id`,
    [`trf-dat06-${Date.now().toString(36)}`]
  );
  const productId = prodRes.rows[0].id;
  await pool.query(
    `INSERT INTO "tenant_shopmarket".inventory (store_id, product_id, variant_id, quantity, min_quantity)
     VALUES ($1, $2, NULL, 20.000, 5.000)`,
    [storeId, productId]
  );

  const idempotencyKey = crypto.randomUUID();
  let transferId: string | null = null;

  try {
    const callTransfer = () => {
      const req = new NextRequest('http://localhost/api/tenant/shopmarket/transfers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          origin_store_id: storeId,
          destination_store_id: destStoreId,
          notes: 'Traslado idempotente DAT06',
          initial_status: 'DRAFT',
          auto_dispatch: true,
          idempotency_key: idempotencyKey,
          items: [{ product_id: productId, quantity: 5 }],
        }),
      });
      return withNextRequestCookies(
        cookie,
        () => transferPost(req, { params: Promise.resolve({ slug: 'shopmarket' }) }),
        '/api/tenant/shopmarket/transfers'
      );
    };

    const r1 = await callTransfer();
    assert.equal(r1.status, 201);
    const j1 = (await r1.json()) as {
      success: boolean;
      idempotent: boolean;
      transfer: { id: string; transfer_number: string; status: string };
    };
    assert.equal(j1.success, true);
    assert.equal(j1.idempotent, false);
    assert.equal(j1.transfer.status, 'DISPATCHED');
    transferId = j1.transfer.id;

    const r2 = await callTransfer();
    assert.equal(r2.status, 200);
    const j2 = (await r2.json()) as {
      success: boolean;
      idempotent: boolean;
      transfer: { id: string; transfer_number: string; status: string };
    };
    assert.equal(j2.success, true);
    assert.equal(j2.idempotent, true);
    assert.equal(j2.transfer.id, j1.transfer.id);
    assert.equal(j2.transfer.transfer_number, j1.transfer.transfer_number);
    assert.equal(j2.transfer.status, 'DISPATCHED');

    const [trfCnt, origInv] = await Promise.all([
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".stock_transfers WHERE idempotency_key = $1`,
        [idempotencyKey]
      ),
      pool.query<{ quantity: string }>(
        `SELECT quantity FROM "tenant_shopmarket".inventory WHERE store_id = $1 AND product_id = $2`,
        [storeId, productId]
      ),
    ]);
    assert.equal(trfCnt.rows[0]?.cnt, 1);
    assert.equal(Number(origInv.rows[0]?.quantity), 15, 'Stock origen debe descontarse 1 sola vez (20 - 5 = 15)');
  } finally {
    if (transferId) {
      await pool.query(`DELETE FROM "tenant_shopmarket".stock_transfer_items WHERE transfer_id = $1`, [transferId]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".stock_transfers WHERE id = $1`, [transferId]).catch(() => {});
    }
    await pool.query(`DELETE FROM "tenant_shopmarket".inventory_movements WHERE product_id = $1`, [productId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".inventory WHERE product_id = $1`, [productId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".products WHERE id = $1`, [productId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".stores WHERE id = $1`, [destStoreId]).catch(() => {});
  }
});
