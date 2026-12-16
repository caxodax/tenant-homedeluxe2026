import { withNextRequestCookies } from '../helpers/next-request-context';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL ??= 'postgres://marketos:marketos_local_dev@127.0.0.1:5434/marketos_local';
process.env.AUTH_SESSION_SECRET ??= '0123456789abcdef0123456789abcdef-dat05-test-key';

test.after(async () => {
  const { pool } = await import('@/lib/db');
  await pool.end();
});

async function getShopmarketContext() {
  const { pool } = await import('@/lib/db');
  const { createSignedSessionToken, STAFF_SESSION_COOKIE } = await import('@/lib/auth/session');

  const [tenantRes, staffRes, storeRes, quotaRes] = await Promise.all([
    pool.query<{ id: string }>(`SELECT id FROM platform.tenants WHERE slug = 'shopmarket' LIMIT 1`),
    pool.query<{
      id: string;
      email: string;
      full_name: string;
      role: string;
      token_version: number;
    }>(
      `SELECT id, email, full_name, role, COALESCE(token_version, 1)::int AS token_version
       FROM "tenant_shopmarket".staff_profiles
       WHERE is_active = true AND role = 'OWNER'
       LIMIT 1`
    ),
    pool.query<{ id: string }>(
      `SELECT id FROM "tenant_shopmarket".stores WHERE is_active = true ORDER BY is_default DESC LIMIT 1`
    ),
    pool.query<{ orders_this_month: number }>(
      `SELECT orders_this_month FROM platform.tenant_quota_usage
       WHERE tenant_id = (SELECT id FROM platform.tenants WHERE slug = 'shopmarket' LIMIT 1)`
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
    tenantSlug: 'shopmarket',
    schemaName: 'tenant_shopmarket',
    ver: staff.token_version,
  });

  return {
    pool,
    tenantId,
    staff,
    storeId,
    ordersThisMonthBefore,
    cookie: `${STAFF_SESSION_COOKIE}=${token}`,
  };
}

test('DAT-05 (1): 10 aperturas simultáneas de turno POS en misma caja -> 1 éxito (201) y 9 rechazos (409)', async () => {
  const { pool, storeId, cookie } = await getShopmarketContext();
  const { POST: shiftPost } = await import('@/app/api/tenant/[slug]/pos/shift/route');

  const idxCheck = await pool.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'tenant_shopmarket'
       AND tablename = 'cash_shifts'
       AND indexname = 'uq_shopmarket_cash_shifts_open_register'`
  );
  assert.equal(idxCheck.rowCount, 1, 'Debe existir uq_shopmarket_cash_shifts_open_register');

  const regCode = `DAT05-${Date.now().toString(36).slice(-6).toUpperCase()}`;
  const regRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".cash_registers (store_id, name, code, is_active)
     VALUES ($1, 'Caja Concurrencia DAT05', $2, true)
     RETURNING id`,
    [storeId, regCode]
  );
  const registerId = regRes.rows[0].id;

  try {
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => {
        const req = new NextRequest('http://localhost/api/tenant/shopmarket/pos/shift', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            store_id: storeId,
            register_code: regCode,
            opening_balance_primary: 50,
            opening_balance_secondary: 0,
          }),
        });
        return withNextRequestCookies(
          cookie,
          () => shiftPost(req, { params: Promise.resolve({ slug: 'shopmarket' }) }),
          '/api/tenant/shopmarket/pos/shift'
        );
      })
    );

    const statuses = responses.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 201).length, 1, `Esperado 1 HTTP 201, recibido ${statuses}`);
    assert.equal(statuses.filter((s) => s === 409).length, 9, `Esperado 9 HTTP 409, recibido ${statuses}`);

    const openCountRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".cash_shifts
       WHERE register_id = $1 AND status = 'OPEN'`,
      [registerId]
    );
    assert.equal(openCountRes.rows[0]?.cnt, 1);
  } finally {
    const shiftsRes = await pool.query<{ id: string }>(
      `SELECT id FROM "tenant_shopmarket".cash_shifts WHERE register_id = $1`,
      [registerId]
    );
    const shiftIds = shiftsRes.rows.map((r) => r.id);
    if (shiftIds.length > 0) {
      await pool.query(
        `DELETE FROM "tenant_shopmarket".audit_logs WHERE entity = 'cash_shift' AND entity_id = ANY($1::uuid[])`,
        [shiftIds]
      ).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".cash_shifts WHERE id = ANY($1::uuid[])`, [shiftIds]).catch(() => {});
    }
    await pool.query(`DELETE FROM "tenant_shopmarket".cash_registers WHERE id = $1`, [registerId]).catch(() => {});
  }
});

test('DAT-05 (2): 10 órdenes simultáneas para el mismo teléfono nuevo -> 10 éxitos, 0 errores 23505, 1 cliente', async () => {
  const { pool, tenantId, storeId, ordersThisMonthBefore } = await getShopmarketContext();

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const prodRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".products (name, slug, price_primary, track_inventory, is_active)
     VALUES ('Producto Concurrencia DAT05', $1, 10.00, false, true)
     RETURNING id`,
    [`prod-dat05-${suffix}`]
  );
  const productId = prodRes.rows[0].id;
  const uniquePhone = `0414${String(Date.now()).slice(-7)}`;
  const createdOrderIds: string[] = [];

  try {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        pool.query<{ res: { success: boolean; order_id: string } }>(
          `SELECT platform.rpc_core_create_order('tenant_shopmarket', $1::jsonb) AS res`,
          [
            JSON.stringify({
              order_source: 'POS_DESK',
              store_id: storeId,
              customer_name: `Cliente Paralelo ${idx}`,
              customer_phone: uniquePhone,
              delivery_type: 'POS_DESK',
              subtotal_primary: 10.0,
              discount_primary: 0.0,
              tax_primary: 0.0,
              shipping_primary: 0.0,
              total_primary: 10.0,
              exchange_rate_applied: 1.0,
              payment: { method: 'CASH_USD', amount: 10.0, currency: 'USD' },
              items: [
                {
                  product_id: productId,
                  product_name: 'Producto Concurrencia DAT05',
                  quantity: 1,
                  unit_price_primary: 10.0,
                  total_price_primary: 10.0,
                },
              ],
            }),
          ]
        )
      )
    );

    assert.equal(results.length, 10);
    for (const r of results) {
      assert.equal(r.rows[0]?.res?.success, true);
      createdOrderIds.push(r.rows[0].res.order_id);
    }

    const custCount = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".customers WHERE phone = $1`,
      [uniquePhone]
    );
    assert.equal(custCount.rows[0]?.cnt, 1, 'Debe consolidarse en exactamente 1 fila en customers');
  } finally {
    if (createdOrderIds.length > 0) {
      await pool.query(
        `DELETE FROM "tenant_shopmarket".audit_logs WHERE entity = 'order' AND entity_id = ANY($1::uuid[])`,
        [createdOrderIds]
      ).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".payments WHERE order_id = ANY($1::uuid[])`, [createdOrderIds]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".order_items WHERE order_id = ANY($1::uuid[])`, [createdOrderIds]).catch(() => {});
      await pool.query(`DELETE FROM "tenant_shopmarket".orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]).catch(() => {});
    }
    await pool.query(`DELETE FROM "tenant_shopmarket".customers WHERE phone = $1`, [uniquePhone]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".products WHERE id = $1`, [productId]).catch(() => {});
    await pool.query(
      `UPDATE platform.tenant_quota_usage SET orders_this_month = $2 WHERE tenant_id = $1`,
      [tenantId, ordersThisMonthBefore]
    ).catch(() => {});
  }
});

test('DAT-05 (3): 2 disparos paralelos de dispatchEdiById -> exactamente 1 llamada al adaptador mock', async () => {
  const { pool } = await getShopmarketContext();
  const { encryptEdiSecret } = await import('@/lib/fiscal/crypto');
  const { dispatchEdiById, registerEdiAdapter } = await import('@/lib/fiscal/edi-dispatcher');

  const providerCode = `mock_dat05_${Date.now().toString(36)}`;
  let adapterCalls = 0;

  registerEdiAdapter({
    providerCode,
    async submitDocument() {
      adapterCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      return {
        outcome: 'ACCEPTED',
        httpStatus: 200,
        externalUuid: crypto.randomUUID(),
        assignedControlCode: 'CTRL-DAT05-001',
      };
    },
    async cancelDocument() {
      return { cancelled: true };
    },
    async queryStatus() {
      return { status: 'ACCEPTED', assignedControlCode: 'CTRL-DAT05-001' };
    },
  });

  const cfgRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".edi_provider_configs
       (provider_code, environment, base_url, api_token_encrypted, is_active)
     VALUES ($1, 'SANDBOX', 'https://mock-edi.example.com', $2, true)
     RETURNING id`,
    [providerCode, encryptEdiSecret('tok-dat05-secret')]
  );
  const cfgId = cfgRes.rows[0].id;
  const entityId = crypto.randomUUID();
  const dispRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".edi_dispatches
       (entity_type, entity_id, provider_code, action, status)
     VALUES ('DOCUMENT', $1, $2, 'ISSUE', 'QUEUED')
     RETURNING id`,
    [entityId, providerCode]
  );
  const dispatchId = dispRes.rows[0].id;

  try {
    const [r1, r2] = await Promise.all([
      dispatchEdiById('tenant_shopmarket', 'shopmarket', dispatchId),
      dispatchEdiById('tenant_shopmarket', 'shopmarket', dispatchId),
    ]);

    assert.equal(adapterCalls, 1, 'El adaptador EDI externo debe invocarse exactamente 1 vez');
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, ['ACCEPTED', 'PROCESSING']);
  } finally {
    await pool.query(`DELETE FROM "tenant_shopmarket".edi_dispatches WHERE id = $1`, [dispatchId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".edi_provider_configs WHERE id = $1`, [cfgId]).catch(() => {});
  }
});

test('DAT-05 (4): 2 reservas auto_assign simultáneas con 2 especialistas libres -> asigna ambos sin APPT_RESOURCE_CONFLICT', async () => {
  const { pool, storeId } = await getShopmarketContext();

  const hasAppt = await pool.query<{ tbl: string | null }>(
    `SELECT to_regclass('tenant_shopmarket.appt_bookings')::text AS tbl`
  );
  if (!hasAppt.rows[0]?.tbl) {
    await pool.query(`SELECT platform.rpc_install_plugin_tables('tenant_shopmarket', 'appointments_booking')`);
  }

  const idxCheck = await pool.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'tenant_shopmarket'
       AND tablename = 'appt_bookings'
       AND indexname = 'idx_shopmarket_appt_bk_hold_expires'`
  );
  assert.equal(idxCheck.rowCount, 1, 'Debe existir idx_shopmarket_appt_bk_hold_expires');

  const suffix = Date.now().toString(36);
  const specRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".appt_specialties (name, slug)
     VALUES ('Especialidad DAT05', $1) RETURNING id`,
    [`esp-dat05-${suffix}`]
  );
  const specId = specRes.rows[0].id;

  const svcRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".appt_services
       (specialty_id, name, slug, duration_minutes, price_primary, deposit_mode, deposit_value, max_concurrent_bookings, is_public_bookable, is_active)
     VALUES ($1, 'Servicio DAT05', $2, 30, 30.00, 'NONE', 0.00, 1, true, true)
     RETURNING id`,
    [specId, `svc-dat05-${suffix}`]
  );
  const serviceId = svcRes.rows[0].id;

  const rRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".appt_resources (resource_type, primary_store_id, display_name, capacity, is_public_selectable, is_active)
     VALUES ('STAFF', $1, 'Esp DAT05 A', 1, true, true), ('STAFF', $1, 'Esp DAT05 B', 1, true, true)
     RETURNING id`,
    [storeId]
  );
  const resIds = rRes.rows.map((r) => r.id);

  await pool.query(
    `INSERT INTO "tenant_shopmarket".appt_resource_services (resource_id, service_id, is_active)
     SELECT unnest($1::uuid[]), $2, true`,
    [resIds, serviceId]
  );

  for (const rId of resIds) {
    await pool.query(
      `INSERT INTO "tenant_shopmarket".appt_schedules (resource_id, store_id, day_of_week, start_time, end_time, slot_step_minutes, is_active)
       SELECT $1, $2, d, '00:00'::time, '23:59'::time, 30, true
       FROM generate_series(0, 6) AS d`,
      [rId, storeId]
    );
  }

  const tomorrow = new Date(Date.now() + 2 * 86400_000);
  tomorrow.setUTCHours(16, 0, 0, 0);
  const startsAt = tomorrow.toISOString();
  const phone1 = `0414111${suffix.slice(-4).padStart(4, '0')}`;
  const phone2 = `0414222${suffix.slice(-4).padStart(4, '0')}`;
  const createdBookingIds: string[] = [];

  try {
    const [b1, b2] = await Promise.all([
      pool.query<{ res: { success: boolean; booking: { id: string; primary_resource_id: string } } }>(
        `SELECT platform.rpc_appt_book_slot('tenant_shopmarket', $1::jsonb, NULL) AS res`,
        [
          JSON.stringify({
            store_id: storeId,
            service_id: serviceId,
            primary_resource_id: null,
            starts_at: startsAt,
            customer_name: 'Paciente Uno DAT05',
            customer_phone: phone1,
            customer_id_number: '20111001',
            source: 'PUBLIC_WEB',
          }),
        ]
      ),
      pool.query<{ res: { success: boolean; booking: { id: string; primary_resource_id: string } } }>(
        `SELECT platform.rpc_appt_book_slot('tenant_shopmarket', $1::jsonb, NULL) AS res`,
        [
          JSON.stringify({
            store_id: storeId,
            service_id: serviceId,
            primary_resource_id: null,
            starts_at: startsAt,
            customer_name: 'Paciente Dos DAT05',
            customer_phone: phone2,
            customer_id_number: '20222002',
            source: 'PUBLIC_WEB',
          }),
        ]
      ),
    ]);

    assert.equal(b1.rows[0].res.success, true);
    assert.equal(b2.rows[0].res.success, true);
    createdBookingIds.push(b1.rows[0].res.booking.id, b2.rows[0].res.booking.id);

    assert.notEqual(
      b1.rows[0].res.booking.primary_resource_id,
      b2.rows[0].res.booking.primary_resource_id,
      'Ambas citas auto_assign deben asignarse a especialistas distintos sin falso conflicto'
    );
  } finally {
    if (createdBookingIds.length > 0) {
      await pool.query(`DELETE FROM "tenant_shopmarket".appt_bookings WHERE id = ANY($1::uuid[])`, [createdBookingIds]).catch(() => {});
    }
    await pool.query(`DELETE FROM "tenant_shopmarket".customers WHERE phone = ANY($1::text[])`, [[phone1, phone2]]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".appt_schedules WHERE resource_id = ANY($1::uuid[])`, [resIds]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".appt_resource_services WHERE resource_id = ANY($1::uuid[])`, [resIds]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".appt_resources WHERE id = ANY($1::uuid[])`, [resIds]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".appt_services WHERE id = $1`, [serviceId]).catch(() => {});
    await pool.query(`DELETE FROM "tenant_shopmarket".appt_specialties WHERE id = $1`, [specId]).catch(() => {});
  }
});

test('DAT-05 (5): fallo simulado en KDS dentro de tables/[id]/order -> rollback completo sin órdenes huérfanas ni descuento de stock', async () => {
  const { pool, tenantId, storeId, ordersThisMonthBefore, cookie } = await getShopmarketContext();
  const { POST: tableOrderPost } = await import('@/app/api/tenant/[slug]/food-service/tables/[id]/order/route');

  const label = `DAT05-KDSFAIL-${Date.now().toString(36).slice(-5)}`;
  const tblRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".fs_tables (store_id, label, seats, status, is_active)
     VALUES ($1, $2, 4, 'FREE', true)
     RETURNING id`,
    [storeId, label]
  );
  const tableId = tblRes.rows[0].id;

  const prodRes = await pool.query<{ id: string }>(
    `INSERT INTO "tenant_shopmarket".products (name, slug, price_primary, track_inventory, current_stock, is_active)
     VALUES ('Plato Rollback DAT05', $1, 15.00, true, 20.000, true)
     RETURNING id`,
    [`plato-rb-dat05-${Date.now().toString(36)}`]
  );
  const productId = prodRes.rows[0].id;
  await pool.query(
    `INSERT INTO "tenant_shopmarket".inventory (store_id, product_id, variant_id, quantity, min_quantity)
     VALUES ($1, $2, NULL, 20.000, 5.000)`,
    [storeId, productId]
  );

  await pool.query(`
    CREATE OR REPLACE FUNCTION "tenant_shopmarket".fn_dat05_fail_kds()
    RETURNS trigger AS $$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM "tenant_shopmarket".fs_table_tickets tt
        JOIN "tenant_shopmarket".fs_tables tb ON tb.id = tt.table_id
        WHERE tt.id = NEW.ticket_id
          AND tb.label LIKE 'DAT05-KDSFAIL-%'
      ) THEN
        RAISE EXCEPTION 'SIMULATED_KDS_FAILURE';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_dat05_fail_kds ON "tenant_shopmarket".fs_kitchen_tickets;
    CREATE TRIGGER trg_dat05_fail_kds
      BEFORE INSERT ON "tenant_shopmarket".fs_kitchen_tickets
      FOR EACH ROW EXECUTE FUNCTION "tenant_shopmarket".fn_dat05_fail_kds();
  `);

  try {
    const req = new NextRequest(`http://localhost/api/tenant/shopmarket/food-service/tables/${tableId}/order`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            product_id: productId,
            product_name: 'Plato Rollback DAT05',
            quantity: 2,
          },
        ],
        covers: 2,
      }),
    });

    const res = await withNextRequestCookies(
      cookie,
      () => tableOrderPost(req, { params: Promise.resolve({ slug: 'shopmarket', id: tableId }) }),
      `/api/tenant/shopmarket/food-service/tables/${tableId}/order`
    );
    assert.equal(res.status, 500);
    const json = (await res.json()) as { error?: string };
    assert.match(json.error || '', /SIMULATED_KDS_FAILURE/);

    const [ordersCnt, ticketCnt, kdsCnt, invRes, tblAfter] = await Promise.all([
      pool.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".order_items WHERE product_id = $1`, [productId]),
      pool.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".fs_table_tickets WHERE table_id = $1`, [tableId]),
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM "tenant_shopmarket".fs_kitchen_tickets kt
         JOIN "tenant_shopmarket".fs_table_tickets tt ON tt.id = kt.ticket_id
         WHERE tt.table_id = $1`,
        [tableId]
      ),
      pool.query<{ quantity: string }>(
        `SELECT quantity FROM "tenant_shopmarket".inventory WHERE store_id = $1 AND product_id = $2`,
        [storeId, productId]
      ),
      pool.query<{ status: string }>(`SELECT status FROM "tenant_shopmarket".fs_tables WHERE id = $1`, [tableId]),
    ]);

    assert.equal(ordersCnt.rows[0]?.cnt, 0, 'No deben quedar renglones de orden');
    assert.equal(ticketCnt.rows[0]?.cnt, 0, 'La apertura de mesa también debe revertirse');
    assert.equal(kdsCnt.rows[0]?.cnt, 0);
    assert.equal(Number(invRes.rows[0]?.quantity), 20);
    assert.equal(tblAfter.rows[0]?.status, 'FREE');
  } finally {
    await pool.query(`DROP TRIGGER IF EXISTS trg_dat05_fail_kds ON "tenant_shopmarket".fs_kitchen_tickets`).catch(() => {});
    await pool.query(`DROP FUNCTION IF EXISTS "tenant_shopmarket".fn_dat05_fail_kds()`).catch(() => {});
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
